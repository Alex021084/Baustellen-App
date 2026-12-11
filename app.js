

const $=x=>document.getElementById(x);

// Einheitlicher, eigener Hinweisdialog für alle Info- und Fehlermeldungen.
(function installAppNotice(){
  const nativeAlert = window.alert.bind(window);
  let overlay = null;
  window.alert = function(message){
    try {
      if (overlay) overlay.remove();
      overlay = document.createElement('div');
      overlay.className = 'appNoticeOverlay';
      overlay.innerHTML = `
        <section class="appNoticeDialog" role="alertdialog" aria-modal="true" aria-labelledby="appNoticeTitle" aria-describedby="appNoticeMessage">
          <div class="appNoticeIcon" aria-hidden="true">!</div>
          <h2 id="appNoticeTitle">Hinweis</h2>
          <p id="appNoticeMessage"></p>
          <button type="button" id="appNoticeOk">Alles klar</button>
        </section>`;
      overlay.querySelector('#appNoticeMessage').textContent = String(message ?? 'Bitte prüfe deine Eingabe.');
      const close = () => { overlay?.remove(); overlay = null; };
      overlay.querySelector('#appNoticeOk').addEventListener('click', close);
      document.body.append(overlay);
      overlay.querySelector('#appNoticeOk').focus();
    } catch (error) {
      console.error('Hinweisdialog konnte nicht angezeigt werden:', error);
      nativeAlert(String(message ?? 'Hinweis'));
    }
  };
})();

// Zuverlässige Bedienung der Tagelohn-Prüf- und Unterschriftsansicht.
// Die Aktionen werden zentral im Capture-Handler verarbeitet, bevor ältere
// Einzelhandler oder Browser-Formularverhalten dazwischenfunken.
document.addEventListener('click', async function(event){
  const button=event.target.closest(
    '#backToEditorFromSummary, #signNow, #saveWithoutSignature, #saveTagelohnFromSummary, #backToSummary, #cancelSignature, #saveSignature'
  );
  if(!button)return;
  event.preventDefault();
  event.stopImmediatePropagation();

  try{
    switch(button.id){
      case 'backToEditorFromSummary':
        tagelohnReadOnly=false;
        tagelohnWizardStep=1;
        renderTagelohnWizard();
        show('editor');
        break;

      case 'signNow':
        show('signatureScreen');
        updateSignatureStatus();
        break;

      case 'backToSummary':
      case 'cancelSignature':
        renderSummary();
        show('summaryScreen');
        updateTagelohnSummarySignatureStatus();
        break;

      case 'saveSignature': {
        if(!hasSignature()){
          alert('Bitte zuerst unterschreiben oder abbrechen.');
          return;
        }
        const signedData=collect();
        syncCustomerEmail(signedData);
        signedData.signature=$('sig').toDataURL('image/png');
        signedData.signed=true;
        signedData.signedAt=new Date().toISOString();

        if(editingReportIndex!==null && reports[editingReportIndex]){
          reports[editingReportIndex]={...reports[editingReportIndex],...signedData};
        }else{
          reports.unshift(signedData);
          editingReportIndex=0;
        }
        tagelohnReadOnly=true;
        const durableSaved=await save();
        if(!durableSaved)alert('Die Unterschrift wurde übernommen, aber die dauerhafte iPad-Speicherung konnte nicht bestätigt werden. Bitte exportiere eine Sicherungsdatei.');
        render();
        renderSummary();
        show('summaryScreen');
        updateTagelohnSummarySignatureStatus();
        break;
      }

      case 'saveTagelohnFromSummary': {
        const saved=collect();
        syncCustomerEmail(saved);
        const previousSaved=editingReportIndex!==null?reports[editingReportIndex]:null;
        const existingSignature=previousSaved?.signature||'';
        const canvasHasSignature=hasSignature();
        saved.signature=canvasHasSignature?$('sig').toDataURL('image/png'):existingSignature;
        saved.signed=canvasHasSignature||!!previousSaved?.signed;
        saved.signedAt=saved.signed?(previousSaved?.signedAt||new Date().toISOString()):null;
        if(editingReportIndex!==null && reports[editingReportIndex]){
          reports[editingReportIndex]={...previousSaved,...saved};
        }else{
          reports.unshift(saved);
          editingReportIndex=0;
        }
        // Unterschrift und Tagelohn werden ausschließlich lokal in der App gespeichert.
        // Keine automatische JSON-Übergabedatei öffnen: Sichern/Teilen soll später
        // ausschließlich die tatsächlich erzeugte PDF übergeben.
        const durableSaved=await save();
        if(!durableSaved)alert('Der Tagelohn liegt weiterhin im bisherigen App-Speicher. Die dauerhafte iPad-Speicherung konnte nicht bestätigt werden.');
        render();
        updateSignatureStatus();
        navigationHistory=[];
        show('archive');
        break;
      }

      case 'saveWithoutSignature':
        await createTagelohnPdfFromSummary();
        break;
    }
  }catch(error){
    console.error('Aktion im Tagelohnnachweis fehlgeschlagen:',error);
    alert('Die Aktion konnte nicht ausgeführt werden: '+(error?.message||error));
  }
}, true);



// Eigenes Stunden-Zahlenfeld: verhindert zuverlässig die iOS-Safari-Tastatur.
let activeHoursInput=null;
function ensureHoursKeypad(){
  if(document.getElementById('hoursKeypad')) return;
  const panel=document.createElement('div');
  panel.id='hoursKeypad';
  panel.className='hoursKeypad';
  panel.setAttribute('aria-label','Stunden eingeben');
  panel.innerHTML=`
    <div class="hoursKeypadHead"><strong>Stunden eingeben</strong><div class="hoursKeypadActions"><button type="button" class="hoursKeypadClose" data-hours-key="close" aria-label="Zahlenfeld schließen">×</button></div></div>
    <div class="hoursKeypadDisplay" aria-live="polite">0</div>
    <div class="hoursKeypadGrid">
      ${['1','2','3','4','5','6','7','8','9',',','0','back'].map(k=>`<button type="button" data-hours-key="${k}">${k==='back'?'⌫':k}</button>`).join('')}
    </div>
    <button type="button" class="hoursKeypadApply" data-hours-key="apply">Übernehmen</button>`;
  document.body.append(panel);
  panel.addEventListener('pointerdown',e=>e.preventDefault());
  const display=panel.querySelector('.hoursKeypadDisplay');
  const syncDisplay=()=>{display.textContent=activeHoursInput?.value||'0';};
  panel.addEventListener('click',e=>{
    const key=e.target.closest('[data-hours-key]')?.dataset.hoursKey;
    if(!key||!activeHoursInput)return;
    let value=activeHoursInput.value||'';
    if(key==='close' || key==='apply'){
      // X schließt das Zahlenfeld ohne die grüne Bestätigung auszulösen.
      // Die bereits eingegebenen Ziffern bleiben im Feld erhalten.
      panel.classList.remove('open');
      activeHoursInput.blur();
      activeHoursInput=null;
      return;
    }
    if(key==='back') value=value.slice(0,-1);
    else if(key===',' ){ if(!value.includes(',')) value=value?value+',':'0,'; }
    else value+=key;
    activeHoursInput.value=value;
    syncDisplay();
    activeHoursInput.dispatchEvent(new Event('input',{bubbles:true}));
    activeHoursInput.dispatchEvent(new Event('change',{bubbles:true}));
  });
}
document.addEventListener('focusin',e=>{
  if(!e.target.matches('.hours, .reportHours, #wizardEmployeeHours, #reportWizardHours'))return;
  ensureHoursKeypad();
  activeHoursInput=e.target;
  const keypad=document.getElementById('hoursKeypad');
  keypad.querySelector('.hoursKeypadDisplay').textContent=activeHoursInput.value||'0';
  keypad.classList.add('open');
});
document.addEventListener('focusout',e=>{
  if(!e.target.matches('.hours, .reportHours, #wizardEmployeeHours, #reportWizardHours'))return;
  // A pointer interaction on the keypad is prevented from stealing focus.
  setTimeout(()=>{if(!activeHoursInput)document.getElementById('hoursKeypad')?.classList.remove('open');},0);
});


// Hauptnavigation sofort registrieren, bevor weitere App-Initialisierung startet.
document.addEventListener('click', function(event) {
  const button = event.target.closest('#navStart, #navBack');
  if (!button) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (button.id === 'navStart') {
    if (typeof selectedReportCustomer !== 'undefined') selectedReportCustomer = null;
    if (typeof selectedReportProject !== 'undefined') selectedReportProject = null;
    if (typeof window !== 'undefined') window.currentSavedTagesbericht = null;
    if (typeof navigationHistory !== 'undefined') navigationHistory = [];
    show('home', {replaceHistory:true});
    if (typeof navigationHistory !== 'undefined') navigationHistory = [];
  } else {
    goBackOneStep();
  }
}, true);

// Robuste zentrale Navigation: funktioniert auch dann, wenn einzelne ältere
// Inline-Handler durch Browser-/Cache-Unterschiede nicht gebunden wurden.
document.addEventListener('click', function(event){
  const button=event.target.closest('button');
  if(!button) return;
  const routes={
    openTagelohn:()=>{renderTagelohnHome();show('tagelohnHome')},
    new2:()=>startNewTagelohn(),
    openTagesbericht:()=>{navigationHistory=[];renderTagesberichtArchive();show('tagesberichtHome');navigationHistory=[]},
    newTagesbericht:()=>{initTagesbericht();show('tagesbericht');},
    backToStartFromReports:()=>{selectedReportCustomer=null;selectedReportProject=null;show('home');},
    openManagementGlobal:()=>show('managementHome'),
    manageEmployeesGlobal:()=>openEmployees(),
    manageTagelohnServicesGlobal:()=>openServices(),
    manageReportServicesGlobal:()=>openReportServices(),
    manageCustomersGlobal:()=>openCustomers(),
    backToStartFromManagement:()=>show('home')
  };
  const action=routes[button.id];
  if(!action) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  action();
}, true);


// Weiter-Schaltfläche des Tagelohn-Assistenten robust im Capture-Handler
// behandeln, damit kein älterer Formular-/Navigationshandler den Klick abfängt.
document.addEventListener('click', function(event){
  const button=event.target.closest('#tagelohnStepNext');
  if(!button)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  try{
    const customer=$('contractorSelect');
    const projectSelect=$('projectSelect');
    const projectInput=$('project');
    const customerSelected=!!(customer && customer.value && customer.value!=='');
    const projectSelected=!!(
      (projectSelect && projectSelect.value && projectSelect.value!=='') ||
      (projectInput && projectInput.value.trim())
    );

    if(tagelohnWizardStep===1){
      if(!customerSelected){
        alert('Bitte zuerst einen Kunden auswählen.');
        return;
      }
      tagelohnWizardStep=2;
      renderTagelohnWizard();
      window.scrollTo(0,0);
      return;
    }
    if(tagelohnWizardStep===2){
      const entries=document.querySelectorAll('#employees .employee');
      if(!entries.length){
        alert('Bitte mindestens einen Mitarbeiter hinzufügen.');
        return;
      }
      tagelohnWizardStep=3;
      renderTagelohnWizard();
      window.scrollTo(0,0);
      return;
    }
    renderSummary();
    show('summaryScreen');
    updateTagelohnSummarySignatureStatus();
  }catch(error){
    console.error('Weiter im Tagelohn-Assistenten fehlgeschlagen:',error);
    alert('Der nächste Schritt konnte nicht geöffnet werden: '+(error?.message||error));
  }
}, true);

function startNewTagelohn(){
  try{
    editingReportIndex=null;
    fill({});
    tagelohnWizardStep=1;
    renderTagelohnWizard();
    show('editor');
  }catch(error){
    console.error('Neuer Tagelohn konnte nicht geöffnet werden:',error);
    alert('Der neue Tagelohn konnte nicht geöffnet werden: '+(error?.message||error));
  }
}

let reports=[];
try{reports=JSON.parse(localStorage.tagelohn||'[]');if(!Array.isArray(reports))reports=[];}catch(_){reports=[];}
let editingReportIndex=null;
let tagelohnReadOnly=false;
let navigationHistory=[];
let archiveSelectedContractor=null;
let archiveSelectedProject=null;
let documentSendMode=false;
const defaultCustomers=[{id:'dreyer',name:'Dreyer Hochbau GmbH & Co. KG',address:'Mühlenberg 12\n27404 Elsdorf'}];
let customers=JSON.parse(localStorage.tagelohnCustomers||'null')||defaultCustomers;
if(!Array.isArray(customers)) customers=[...defaultCustomers];
customers=customers.map(c=>({...c,email:String(c.email||''),projects:Array.isArray(c.projects)?c.projects:[]}));
// Bereits verwendete Bauvorhaben aus vorhandenen Nachweisen übernehmen.
reports.forEach(r=>{const c=customers.find(x=>x.name===r.contractor);const project=String(r.project||'').trim();if(c&&project&&!c.projects.some(p=>p.toLowerCase()===project.toLowerCase()))c.projects.push(project);});
let services=JSON.parse(localStorage.tagelohnServices||'null');
let employees=JSON.parse(localStorage.tagelohnEmployees||'null');
const defaultServices=[
  'Vorarbeiter',
  'Facharbeiter',
  'Minibagger',
  'Kompaktbagger',
  'Kompaktbagger mit Hydraulikmeißel',
  'Raupenbagger',
  'Radlader 1,5 cbm',
  'Radlader 3 cbm',
  'Radlader mit Planmatic',
  'LKW Solo',
  'LKW Anhängerzug',
  'LKW mit Tieflader',
  'Asphaltwalze',
  'Transporter'
];
if(!Array.isArray(services)||!services.length) services=[...defaultServices];
const defaultEmployees=[
  'Alexander Geestmann',
  'Dennis Dählmann',
  'Thorsten Dählmann',
  'Joachim Ziegler',
  'Kevin Wicke',
  'Mario Wicke-Porath',
  'Steven Jansen'
];
if(!Array.isArray(employees)||!employees.length) employees=[...defaultEmployees];


function cleanCustomerDisplayName(name){
  return String(name||'')
    .replace(/\s*,?\s+GmbH\s*&\s*Co\.\s*KG\.?$/i,'')
    .replace(/\s*,?\s+GmbH$/i,'')
    .replace(/\s*,?\s+AG$/i,'')
    .replace(/\s*,?\s+UG\s*\(haftungsbeschränkt\)$/i,'')
    .replace(/\s*,?\s+UG$/i,'')
    .replace(/\s*,?\s+e\.?\s*K\.?$/i,'')
    .trim();
}
function renderReportCustomerSelect(selectedName=''){
  const s=$('reportCustomerSelect');
  if(!s)return;
  s.innerHTML='<option value="">— Kunde auswählen —</option>'+
    customers.map(c=>`<option value="${esc(c.id)}">${esc(cleanCustomerDisplayName(c.name))}</option>`).join('');
  const c=customers.find(x=>x.name===selectedName);
  s.value=c?c.id:'';
  renderReportProjectSelect();
}
function renderReportProjectSelect(selectedProject='') {
  const s=$('reportProjectSelect');
  if(!s)return;
  const c=customers.find(x=>x.id===$('reportCustomerSelect')?.value);
  const projects=Array.isArray(c?.projects)?c.projects:[];
  s.innerHTML='<option value="">— Bauvorhaben auswählen —</option>'+
    projects.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join('');
  s.value=projects.includes(selectedProject)?selectedProject:'';
  loadReportWeather();
}
function initTagesbericht(){
  initWeatherLocationHelp();
  const d=$('reportDate');
  const display=$('reportDateDisplay');
  if(d){
    if(!d.value)d.value=today();
    if(display)display.value=formatLongDate(d.value);
    d.onchange=()=>{if(display)display.value=formatLongDate(d.value);loadReportWeather()};
  }
  renderReportCustomerSelect();
  const c=$('reportCustomerSelect');
  if(c)c.onchange=()=>renderReportProjectSelect();
  const p=$('reportProjectSelect');
  if(p)p.onchange=()=>loadReportWeather();
  loadReportWeather();
}

function setReportWeather(temp='—', precipitation='—', status=''){
  const t=$('reportTemperature'), p=$('reportPrecipitation'), s=$('reportWeatherStatus');
  if(t)t.textContent=temp;
  if(p)p.textContent=precipitation;
  if(s)s.textContent=status;
}
function setWeatherLocationDenied(show){
  const notice=$('weatherLocationNotice');
  if(notice)notice.hidden=!show;
}
function initWeatherLocationHelp(){
  const overlay=$('weatherLocationHelp');
  $('weatherLocationHelpButton')?.addEventListener('click',()=>{if(overlay)overlay.hidden=false;});
  $('weatherHelpClose')?.addEventListener('click',()=>{if(overlay)overlay.hidden=true;});
}
function normalizeAddress(address){
  return String(address||'').replaceAll('\n',' ').replace(/\s+/g,' ').trim();
}
async function getCurrentDeviceLocation(){
  if(!('geolocation' in navigator)) throw new Error('Standort des Handys wird von diesem Browser nicht unterstützt');
  return await new Promise((resolve,reject)=>{
    navigator.geolocation.getCurrentPosition(
      pos=>resolve({latitude:pos.coords.latitude,longitude:pos.coords.longitude}),
      err=>{
        const msg=err?.code===1?'Standortfreigabe wurde nicht erlaubt.':err?.code===2?'Standort konnte nicht ermittelt werden.':'Standortabfrage ist fehlgeschlagen.';
        const error=new Error(msg); error.code=err?.code; reject(error);
      },
      {enableHighAccuracy:true,timeout:12000,maximumAge:300000}
    );
  });
}
async function geocodeCustomerAddress(address){
  const q=normalizeAddress(address);
  if(!q)return null;
  const url='https://geocoding-api.open-meteo.com/v1/search?name='+encodeURIComponent(q)+'&count=1&language=de&format=json';
  const res=await fetch(url);
  if(!res.ok)throw new Error('Geocoding fehlgeschlagen');
  const data=await res.json();
  const r=data?.results?.[0];
  return r?{latitude:r.latitude,longitude:r.longitude,name:r.name,country:r.country}:null;
}
async function fetchDailyWeather(lat,lon,date){
  const todayDate=today();
  const params=new URLSearchParams({
    latitude:String(lat),longitude:String(lon),
    daily:'temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,cloud_cover_mean',
    temperature_unit:'celsius',precipitation_unit:'mm',timezone:'auto',
    start_date:date,end_date:date
  });
  const endpoint=date < todayDate
    ? 'https://archive-api.open-meteo.com/v1/archive'
    : 'https://api.open-meteo.com/v1/forecast';
  const res=await fetch(endpoint+'?'+params.toString());
  if(!res.ok)throw new Error('Wetterabfrage fehlgeschlagen');
  const data=await res.json();
  const idx=Array.isArray(data?.daily?.time)?data.daily.time.indexOf(date):-1;
  if(idx<0)throw new Error('Für diesen Tag liegen keine Wetterdaten vor');
  return {
    min:data.daily.temperature_2m_min?.[idx],
    max:data.daily.temperature_2m_max?.[idx],
    precipitation:data.daily.precipitation_sum?.[idx],
    wind:data.daily.wind_speed_10m_max?.[idx],
    cloudiness:data.daily.cloud_cover_mean?.[idx]
  };
}
function describeCloudiness(value){
  if(!Number.isFinite(value)) return '—';
  if(value<=10) return 'sonnig';
  if(value<=25) return 'überwiegend sonnig';
  if(value<=45) return 'teils sonnig';
  if(value<=65) return 'leicht bewölkt';
  if(value<=85) return 'stark bewölkt';
  return 'bedeckt';
}
let weatherRequestToken=0;
async function loadReportWeather(){
  const token=++weatherRequestToken;
  const date=$('reportDate')?.value;
  const customerId=$('reportCustomerSelect')?.value;
  if(!date||!customerId){setReportWeather('—','—','');return;}
  setReportWeather('…','…','Standort des Handys wird ermittelt …');
  setWeatherLocationDenied(false);
  try{
    let geo=null;
    let locationLabel='Handy-Standort';
    try{
      geo=await getCurrentDeviceLocation();
      setWeatherLocationDenied(false);
    }catch(locationErr){
      if(locationErr?.code===1)setWeatherLocationDenied(true);
      const customer=customers.find(c=>c.id===customerId);
      if(customer?.address){
        setReportWeather('…','…','Handy-Standort nicht verfügbar – Anschrift wird versucht …');
        geo=await geocodeCustomerAddress(customer.address);
        locationLabel='Baustellenanschrift';
      }else throw locationErr;
    }
    if(token!==weatherRequestToken)return;
    if(!geo)throw new Error('Standort konnte nicht ermittelt werden');
    const weather=await fetchDailyWeather(geo.latitude,geo.longitude,date);
    if(token!==weatherRequestToken)return;
    const min=Number.isFinite(weather.min)?Math.round(weather.min):null;
    const max=Number.isFinite(weather.max)?Math.round(weather.max):null;
    const temp=min!==null&&max!==null?`${min}–${max} °C`:max!==null?`${max} °C`:min!==null?`${min} °C`:'—';
    const precip=Number.isFinite(weather.precipitation)?`${weather.precipitation.toLocaleString('de-DE',{maximumFractionDigits:1})} mm`:'—';
    setReportWeather(temp,precip,`Automatisch über ${locationLabel} für ${date.split('-').reverse().join('.')} geladen.`);
    const weatherBox=$('reportTemperature')?.closest('.weatherGrid');
    if(weatherBox){weatherBox.dataset.wind=Number.isFinite(weather.wind)?`${Math.round(weather.wind)} km/h`:'';weatherBox.dataset.cloudiness=describeCloudiness(weather.cloudiness);}
  }catch(err){
    if(token!==weatherRequestToken)return;
    const weatherBox=$('reportTemperature')?.closest('.weatherGrid');
    if(weatherBox){weatherBox.dataset.wind='';weatherBox.dataset.cloudiness='';}
    setReportWeather('—','—',err?.message||'Wetterdaten konnten nicht geladen werden.');
  }
}

let reportEmployeeEntries=[];
let reportEmployeeRoles=JSON.parse(localStorage.tagesberichtFunktionen||'null');
if(!Array.isArray(reportEmployeeRoles)||!reportEmployeeRoles.length) reportEmployeeRoles=['Vorarbeiter','Facharbeiter','Maschinist','LKW','Praktikant'];
function persistReportRoles(){localStorage.tagesberichtFunktionen=JSON.stringify(reportEmployeeRoles)}
function reportEmployeeOptions(selected=''){
  return '<option value="">— Mitarbeiter auswählen —</option>'+employees.map(e=>`<option value="${esc(e)}"${e===selected?' selected':''}>${esc(e)}</option>`).join('');
}
function reportRoleOptions(selected=''){
  return '<option value="">— Funktion auswählen —</option>'+reportEmployeeRoles.map(r=>`<option value="${esc(r)}"${r===selected?' selected':''}>${esc(r)}</option>`).join('');
}
function reportTimeOptions(selected=''){ return timeOptions(selected); }
function reportPauseOptions(selected=0){ return pauseOptions(selected); }
function calcReportEmployeeCard(card){
  const s=card.querySelector('.reportStart')?.value||'', e=card.querySelector('.reportEnd')?.value||'', p=+(card.querySelector('.reportPause')?.value||0);
  const out=card.querySelector('.reportHours');
  if(!out)return;
  if(s&&e){
    const a=s.split(':').map(Number), b=e.split(':').map(Number);
    const m=b[0]*60+b[1]-a[0]*60-a[1]-p;
    if(m>=0) out.value=(m/60).toFixed(2).replace('.',',');
    else out.value='';
  }
}
function renderReportEmployeeEntry(entry={}){
  const wrap=$('reportEmployeeEntries'); if(!wrap)return;
  const d=document.createElement('div'); d.className='reportEmployeeCard reportEmployeeCompact';
  d.innerHTML=`<div class="employeeCompactHead">
    <div class="employeeCompactIdentity"><strong class="reportCompactName">${esc(entry.name||'')}</strong><span class="employeeCompactService">${esc(entry.role||'Funktion auswählen')}</span></div>
    <label class="employeeHoursLabel">Std.<input class="reportHours" type="text" inputmode="none" autocomplete="off" aria-label="Stunden" placeholder="7,5" value="${String(entry.hours??'').replace('.',',')}"></label>
    <button type="button" class="reportEmployeeDelete" aria-label="Mitarbeiter entfernen">×</button>
  </div>
  <input class="reportName" type="hidden" value="${esc(entry.name||'')}"><input class="reportServiceValue" type="hidden" value="${esc(entry.role||'')}">
  <div class="grid grid3 reportTimeGrid employeeCompactTimes">
    <label>Arbeitsbeginn<select class="reportStart timeSelect" aria-label="Arbeitsbeginn auswählen">${reportTimeOptions(entry.start||'')}</select></label>
    <label>Arbeitsende<select class="reportEnd timeSelect" aria-label="Arbeitsende auswählen">${reportTimeOptions(entry.end||'')}</select></label>
    <label>Pause<select class="reportPause" aria-label="Pause auswählen">${reportPauseOptions(entry.pause??0)}</select></label>
  </div>`;
  d.querySelector('.reportEmployeeDelete').onclick=()=>d.remove();
  ['reportStart','reportEnd','reportPause'].forEach(c=>d.querySelector('.'+c).addEventListener('change',()=>calcReportEmployeeCard(d)));
  d.querySelector('.reportHours').addEventListener('change',ev=>{
    const v=parseHoursValue(ev.target.value);
    if(v>24){alert('Bitte höchstens 24 Stunden eingeben.');ev.target.value='';}
  });
  wrap.appendChild(d);
}
function addReportEmployee(){
  if(!employees.length){alert('Bitte lege zuerst unter Verwaltung mindestens einen Mitarbeiter an.');return;}
  let modal=document.getElementById('reportEmployeeWizard');
  if(!modal){
    modal=document.createElement('div');modal.id='reportEmployeeWizard';modal.className='tagelohnEmployeeWizardOverlay';
    modal.innerHTML=`<div class="tagelohnEmployeeWizardDialog" role="dialog" aria-modal="true" aria-labelledby="reportEmployeeWizardTitle">
      <button type="button" class="tagelohnEmployeeWizardClose" aria-label="Schließen">×</button>
      <div class="tagelohnEmployeeWizardStep" id="reportEmployeeWizardStep">Mitarbeiter</div>
      <h2 id="reportEmployeeWizardTitle">Mitarbeiter auswählen</h2>
      <div id="reportEmployeeWizardBody"></div>
      <div class="tagelohnEmployeeWizardActions"><button type="button" class="secondary" id="reportEmployeeWizardCancel">Abbrechen</button><button type="button" class="primary" id="reportEmployeeWizardNext" style="display:none">Mitarbeiter hinzufügen</button></div>
    </div>`;document.body.append(modal);
  }
  let stage=1,name='',role='';
  const body=modal.querySelector('#reportEmployeeWizardBody'),title=modal.querySelector('#reportEmployeeWizardTitle'),step=modal.querySelector('#reportEmployeeWizardStep'),next=modal.querySelector('#reportEmployeeWizardNext');
  const close=()=>modal.classList.remove('open');
  const cancel=()=>close();
  const showRole=()=>{
    stage=2;step.textContent='Schritt 2 von 3 · Funktion';title.textContent='Funktion auswählen';next.style.display='none';
    body.innerHTML=`<p class="hint"><strong>${esc(name)}</strong></p><div class="tagelohnActivityChoices reportFunctionChoices"></div>`;
    const choices=body.querySelector('.reportFunctionChoices');
    if(!reportEmployeeRoles.length){alert('Bitte lege zuerst unter Verwaltung eine Funktion für den Tagesbericht an.');renderStage1();return;}
    reportEmployeeRoles.forEach(v=>{const b=document.createElement('button');b.type='button';b.className='tagelohnActivityChoice';b.textContent=v;b.onclick=()=>{role=v;showTimeEntry();};choices.append(b);});
  };
  const calculateHours=()=>{
    const s=body.querySelector('#reportWizardStart').value,e=body.querySelector('#reportWizardEnd').value,p=Number(body.querySelector('#reportWizardPause').value||0);
    if(!s||!e)return;
    const [sh,sm]=s.split(':').map(Number),[eh,em]=e.split(':').map(Number),minutes=eh*60+em-sh*60-sm-p;
    if(minutes>=0)body.querySelector('#reportWizardHours').value=(minutes/60).toFixed(2).replace('.',',');
    else {body.querySelector('#reportWizardHours').value='';alert('Das Arbeitsende liegt vor dem Arbeitsbeginn.');}
  };
  const showTimeEntry=()=>{
    stage=3;step.textContent='Schritt 3 von 3 · Arbeitszeit';title.textContent='Arbeitszeit eintragen';next.style.display='inline-flex';next.textContent='Mitarbeiter hinzufügen';
    body.innerHTML=`<p class="hint"><strong>${esc(name)}</strong> · ${esc(role)}</p>
      <label class="wizardHoursTop">Stunden<input id="reportWizardHours" type="text" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false" readonly aria-label="Stunden über das App-Zahlenfeld eingeben" placeholder="z. B. 7,5"></label>
      <div class="tagelohnTimeFields"><label>Arbeitsbeginn<select id="reportWizardStart" class="timeSelect">${timeOptions('')}</select></label><label>Arbeitsende<select id="reportWizardEnd" class="timeSelect">${timeOptions('')}</select></label><label>Pause<select id="reportWizardPause">${pauseOptions(0)}</select></label></div>
      <p class="wizardHoursHint">Die Stunden werden automatisch berechnet, sobald Beginn und Ende eingetragen sind. Du kannst sie oben auch direkt ändern.</p>`;
    ['reportWizardStart','reportWizardEnd','reportWizardPause'].forEach(id=>body.querySelector('#'+id).addEventListener('change',calculateHours));
  };
  modal.querySelector('.tagelohnEmployeeWizardClose').onclick=cancel;
  modal.querySelector('#reportEmployeeWizardCancel').onclick=cancel;
  // Das Fenster bleibt offen, wenn außerhalb des Dialogs getippt wird. Schließen nur über X/Abbrechen.
  next.onclick=()=>{
    if(stage!==3)return;
    const start=body.querySelector('#reportWizardStart').value,end=body.querySelector('#reportWizardEnd').value,pause=Number(body.querySelector('#reportWizardPause').value||0);
    const raw=body.querySelector('#reportWizardHours').value.trim().replace(',','.'),value=Number(raw);
    if(!raw||!Number.isFinite(value)||value<=0||value>24){alert('Bitte eine gültige Stundenzahl zwischen 0 und 24 eingeben oder Arbeitsbeginn und -ende auswählen.');return;}
    if((start&&!end)||(!start&&end)){alert('Bitte Arbeitsbeginn und Arbeitsende vollständig eingeben.');return;}
    if(start&&end){const [sh,sm]=start.split(':').map(Number),[eh,em]=end.split(':').map(Number);if(eh*60+em-sh*60-sm-pause<0){alert('Das Arbeitsende liegt vor dem Arbeitsbeginn.');return;}}
    renderReportEmployeeEntry({name,role,start,end,pause,hours:value.toFixed(2).replace('.',',')});close();
  };
  function renderStage1(){
    stage=1;step.textContent='Schritt 1 von 3 · Mitarbeiter';title.textContent='Mitarbeiter auswählen';next.style.display='none';
    body.innerHTML='<div class="tagelohnEmployeeChoices reportEmployeeChoices" aria-label="Mitarbeiterliste"></div>';
    const list=body.querySelector('.reportEmployeeChoices');
    employees.forEach(employee=>{const b=document.createElement('button');b.type='button';b.className='tagelohnEmployeeChoice';b.textContent=employee;b.onclick=()=>{name=employee;showRole();};list.append(b);});
  }
  renderStage1();modal.classList.add('open');
}
function initTagesberichtEmployees(){
  const wrap=$('reportEmployeeEntries'); if(!wrap)return;
  wrap.innerHTML='';reportEmployeeEntries=[];
}

let reportWorkEntries=[];
let reportMaterialEntries=[];
function addReportListEntry(containerId, value=''){
  const wrap=$(containerId);
  if(!wrap)return;
  const row=document.createElement('div');
  row.className='reportListEntry';
  row.innerHTML=`<input type="text" value="${esc(value)}" placeholder="Eintrag eingeben..." aria-label="Eintrag"><button type="button" class="reportListDelete" aria-label="Eintrag entfernen">×</button>`;
  row.querySelector('.reportListDelete').onclick=()=>row.remove();
  wrap.appendChild(row);
  row.querySelector('input').focus();
}
function initTagesberichtWorks(){
  const works=$('reportWorksEntries'), materials=$('reportMaterialsEntries');
  if(!works||!materials)return;
  works.innerHTML=''; materials.innerHTML='';
  (reportWorkEntries.length?reportWorkEntries:['']).forEach(v=>addReportListEntry('reportWorksEntries',v));
  reportMaterialEntries.forEach(v=>addReportListEntry('reportMaterialsEntries',v));
}
function collectReportList(containerId){
  return [...document.querySelectorAll(`#${containerId} input`)].map(x=>x.value.trim()).filter(Boolean);
}
function collectReportEmployees(){
  return [...document.querySelectorAll('#reportEmployeeEntries .reportEmployeeCard')].map(d=>({
    name:d.querySelector('.reportName')?.value||'',
    service:d.querySelector('.reportServiceValue')?.value||'',
    role:d.querySelector('.reportServiceValue')?.value||'',
    start:d.querySelector('.reportStart')?.value||'',
    end:d.querySelector('.reportEnd')?.value||'',
    pause:+(d.querySelector('.reportPause')?.value||0),
    hours:parseHoursValue(d.querySelector('.reportHours')?.value||'0')
  })).filter(e=>e.name||e.role||e.start||e.end);
}


let materialManagerPath=[];
function getMaterialManagerNode(){
 let node={folders:materialCatalog,items:[]};
 for(const name of materialManagerPath){node=(node.folders||[]).find(x=>x.name===name)||{folders:[],items:[]};}
 return node;
}
let materialSortSerial=0;
function attachCatalogTileSort(tile,collection,container){
 let timer=null,dragging=false,startY=0,touchId=null,mouseDown=false;
 const key=`catalog-sort-${++materialSortSerial}`;tile.dataset.sortKey=key;
 const clear=()=>{if(timer){clearTimeout(timer);timer=null;}};
 const move=(x,y)=>{
  const siblings=[...container.children].filter(el=>el!==tile&&el.classList.contains('catalogSortableTile'));
  let target=null;
  for(const sibling of siblings){const r=sibling.getBoundingClientRect();if(y<r.top+r.height/2){target=sibling;break;}}
  if(target)container.insertBefore(tile,target);else container.appendChild(tile);
 };
 const begin=()=>{dragging=true;tile.classList.add('materialRowDragging');document.body.classList.add('itemSortActive');if(navigator.vibrate)navigator.vibrate(22);};
 const finish=()=>{clear();if(dragging){tile.classList.remove('materialRowDragging');document.body.classList.remove('itemSortActive');const byKey=new Map([...container.children].map(el=>[el.dataset.sortKey,el._catalogItem]));const ordered=[...container.children].map(el=>byKey.get(el.dataset.sortKey)).filter(Boolean);if(ordered.length===collection.length){collection.splice(0,collection.length,...ordered);persistMaterialCatalog();}}dragging=false;touchId=null;mouseDown=false;};
 tile._catalogItem=collection.find(x=>x===tile._catalogItem)||null;
 tile.addEventListener('contextmenu',e=>e.preventDefault());
 tile.addEventListener('touchstart',e=>{if(e.touches.length!==1||e.target.closest('button,input'))return;const t=e.touches[0];touchId=t.identifier;startY=t.clientY;clear();timer=setTimeout(begin,450);},{passive:true});
 tile.addEventListener('touchmove',e=>{if(touchId===null)return;const t=[...e.touches].find(x=>x.identifier===touchId);if(!t)return;if(!dragging&&Math.abs(t.clientY-startY)>12){clear();touchId=null;return;}if(dragging){e.preventDefault();move(t.clientX,t.clientY);}},{passive:false});
 tile.addEventListener('touchend',finish,{passive:true});tile.addEventListener('touchcancel',finish,{passive:true});
 tile.addEventListener('mousedown',e=>{if(e.button!==0||e.target.closest('button,input'))return;mouseDown=true;startY=e.clientY;clear();timer=setTimeout(begin,450);});
 const mouseMove=e=>{if(!mouseDown)return;if(!dragging&&Math.abs(e.clientY-startY)>12){clear();return;}if(dragging)move(e.clientX,e.clientY);};
 const mouseUp=()=>{if(mouseDown)finish();};document.addEventListener('mousemove',mouseMove);document.addEventListener('mouseup',mouseUp);
}
function countCatalogMaterials(node){return (node.items||[]).length+(node.folders||[]).reduce((sum,folder)=>sum+countCatalogMaterials(folder),0)}
function renderMaterialManager(){
 const host=$('materialCategoryList');if(!host)return;
 const node=getMaterialManagerNode();host.innerHTML='';
 const crumbs=document.createElement('div');crumbs.className='materialFolderCrumbs';
 const root=document.createElement('button');root.type='button';root.textContent='Materialverwaltung';root.onclick=()=>{materialManagerPath=[];renderMaterialManager()};crumbs.append(root);
 let trail=[];materialManagerPath.forEach(name=>{trail.push(name);const targetPath=trail.slice();const b=document.createElement('button');b.type='button';b.textContent='› '+name;b.onclick=()=>{materialManagerPath=targetPath.slice();renderMaterialManager()};crumbs.append(b)});host.append(crumbs);
 const tiles=document.createElement('div');tiles.className='materialFolderGrid';
 (node.folders||[]).forEach((folder,index)=>{
  const tile=document.createElement('div');tile.className='materialFolderTile catalogSortableTile';tile._catalogItem=folder;
  const open=document.createElement('button');open.type='button';open.className='materialFolderOpen';open.innerHTML=`<span class="materialFolderGlyph">▰</span><b>${esc(folder.name)}</b>`;open.onclick=()=>{materialManagerPath.push(folder.name);renderMaterialManager()};
  const edit=document.createElement('button');edit.type='button';edit.className='materialTileEdit';edit.title='Ordner umbenennen';edit.setAttribute('aria-label','Ordner umbenennen');edit.textContent='✎';edit.onclick=()=>{const name=prompt('Ordnername ändern:',folder.name);if(name&&name.trim()){folder.name=name.trim();persistMaterialCatalog();renderMaterialManager()}};
  const del=document.createElement('button');del.type='button';del.className='materialFolderDelete';del.textContent='×';del.title='Ordner löschen';del.onclick=()=>{if(confirm(`Ordner „${folder.name}“ mit Inhalt löschen?`)){node.folders.splice(index,1);persistMaterialCatalog();renderMaterialManager()}};
  tile.append(open,edit,del);tiles.append(tile);attachCatalogTileSort(tile,node.folders,tiles);
 });host.append(tiles);
 const controls=document.createElement('div');controls.className='materialFolderControls';
 controls.innerHTML='<div class="materialSubheading"><h4>In diesem Bereich hinzufügen</h4></div><div class="materialFormRow"><input id="materialNewFolder" placeholder="Neuer Unterordner, z. B. DN 100"><button type="button" class="primary" id="materialCreateFolder">＋ Ordner</button></div><div class="materialCreateGrid"><label>Materialname<input id="materialName" placeholder="Materialname"></label><label>Einheit<input id="materialUnit" placeholder="z. B. m, Stk, t"></label></div><button type="button" class="primary saveManage materialSaveButton" id="materialAddInFolder">Material speichern</button>';
 host.append(controls);
 const list=document.createElement('div');list.className='materialFolderGrid materialFolderMaterials';host.append(list);
 (node.items||[]).forEach((item,index)=>{
  const tile=document.createElement('div');tile.className='materialItemTile catalogSortableTile';tile._catalogItem=item;
  const identity=document.createElement('div');identity.className='materialItemTileText';identity.innerHTML=`<b>${esc(item.name)}</b><small>${esc(item.unit||'Einheit nicht angegeben')}</small>`;
  const edit=document.createElement('button');edit.type='button';edit.className='materialTileEdit';edit.title='Material bearbeiten';edit.setAttribute('aria-label','Material bearbeiten');edit.textContent='✎';edit.onclick=()=>{const name=prompt('Materialname ändern:',item.name);if(name===null)return;const unit=prompt('Einheit ändern:',item.unit||'Stk');if(unit===null)return;if(!name.trim())return alert('Der Materialname darf nicht leer sein.');item.name=name.trim();item.unit=unit.trim()||'Stk';persistMaterialCatalog();renderMaterialManager()};
  const del=document.createElement('button');del.type='button';del.className='materialItemDelete';del.textContent='×';del.title='Material löschen';del.onclick=()=>{node.items.splice(index,1);persistMaterialCatalog();renderMaterialManager()};
  tile.append(identity,edit,del);list.append(tile);attachCatalogTileSort(tile,node.items,list);
 });
 host.querySelector('#materialCreateFolder').onclick=()=>{const input=host.querySelector('#materialNewFolder'),name=input.value.trim();if(!name)return;node.folders=node.folders||[];if(node.folders.some(x=>x.name.toLowerCase()===name.toLowerCase())){alert('Diesen Ordner gibt es bereits.');return;}const created={name,folders:[],items:[]};if(/^DN\s*\d+/i.test(name)&&materialManagerPath.some(part=>/^kg(?:\s*2000)?$/i.test(String(part).trim())))seedSharedKgDnFolder(created);node.folders.push(created);persistMaterialCatalog();renderMaterialManager()};
 host.querySelector('#materialAddInFolder').onclick=()=>{const name=host.querySelector('#materialName').value.trim(),unit=host.querySelector('#materialUnit').value.trim();if(!name){alert('Bitte einen Materialnamen eingeben.');return;}node.items=node.items||[];node.items.push({name,unit:unit||'Stk'});persistMaterialCatalog();renderMaterialManager()};
}
function renderMaterialManagerList(){renderMaterialManager();}
function addMaterialCategory(){const input=$('materialCategoryName');if(!input)return;const name=input.value.trim();if(!name)return;if(materialCatalog.some(x=>x.name.toLowerCase()===name.toLowerCase())){alert('Diesen Bereich gibt es bereits.');return;}materialCatalog.push({name,folders:[],items:[]});persistMaterialCatalog();input.value='';materialManagerPath=[];renderMaterialManager();}
function attachMaterialLongPressSort(row,cat,list){
  let timer=null,dragging=false,startY=0,touchId=null,mouseDown=false;
  const clear=()=>{if(timer){clearTimeout(timer);timer=null;}};
  const move=(x,y)=>{
    const rows=[...list.querySelectorAll(':scope > .materialManagerRow')].filter(x=>x!==row);
    let target=null;
    for(const sibling of rows){
      const r=sibling.getBoundingClientRect(),cy=r.top+r.height/2,cx=r.left+r.width/2;
      if(y<cy-2||(Math.abs(y-cy)<=Math.max(8,r.height/2)&&x<cx)){target=sibling;break;}
    }
    if(target)list.insertBefore(row,target);else list.appendChild(row);
  };
  const begin=()=>{dragging=true;row.classList.add('materialRowDragging');document.body.classList.add('itemSortActive');if(navigator.vibrate)navigator.vibrate(22);};
  const finish=()=>{
    clear();
    if(dragging){
      row.classList.remove('materialRowDragging');document.body.classList.remove('itemSortActive');
      cat.items=[...list.querySelectorAll(':scope > .materialManagerRow')].map(el=>cat.items.find(x=>x.name===el.dataset.materialName)).filter(Boolean);
      persistMaterialCatalog();
    }
    dragging=false;touchId=null;mouseDown=false;
  };
  row.dataset.materialName=cat.items.find((x)=>x.name===row.querySelector('b')?.textContent)?.name||row.querySelector('b')?.textContent||'';
  row.addEventListener('contextmenu',e=>e.preventDefault());
  row.addEventListener('touchstart',e=>{
    if(e.touches.length!==1||e.target.closest('button'))return;
    const t=e.touches[0];touchId=t.identifier;startY=t.clientY;clear();timer=setTimeout(begin,450);
  },{passive:true});
  row.addEventListener('touchmove',e=>{
    if(touchId===null)return;const t=[...e.touches].find(x=>x.identifier===touchId);if(!t)return;
    if(!dragging&&Math.abs(t.clientY-startY)>12){clear();touchId=null;return;}
    if(dragging){e.preventDefault();move(t.clientX,t.clientY);}
  },{passive:false});
  row.addEventListener('touchend',finish,{passive:true});row.addEventListener('touchcancel',finish,{passive:true});
  row.addEventListener('mousedown',e=>{if(e.button!==0||e.target.closest('button'))return;mouseDown=true;startY=e.clientY;clear();timer=setTimeout(begin,450);});
  const mouseMove=e=>{if(!mouseDown)return;if(!dragging&&Math.abs(e.clientY-startY)>12){clear();return;}if(dragging)move(e.clientX,e.clientY);};
  const mouseUp=()=>{if(mouseDown)finish();};
  document.addEventListener('mousemove',mouseMove);document.addEventListener('mouseup',mouseUp);
}
function renderMaterialManagerList(){
  const list=$('materialManagerList'),category=$('materialManagerCategory')?.value;
  if(!list)return;list.innerHTML='';
  const cat=materialCatalog.find(c=>c.name===category);
  if(!cat){list.innerHTML='<div class="materialEmptyState"><span>▤</span><b>Noch keine Kategorie vorhanden</b><small>Lege zuerst oben eine Materialkategorie an.</small></div>';return;}
  if(!cat.items.length)list.innerHTML='<div class="materialEmptyState"><span>＋</span><b>Noch keine Materialien</b><small>Füge das erste Material für diese Kategorie hinzu.</small></div>';
  cat.items.forEach((item,index)=>{const row=document.createElement('div');row.className='materialManagerRow';row.innerHTML=`<span class="materialItemIdentity"><span><b>${esc(item.name)}</b><small>${esc(item.unit||'Einheit nicht angegeben')}</small></span></span><button type="button" class="del" aria-label="Material löschen" title="Material löschen">×</button>`;row.querySelector('button').onclick=()=>{cat.items.splice(index,1);persistMaterialCatalog();renderMaterialManagerList()};list.append(row);attachMaterialLongPressSort(row,cat,list)});
}
function addMaterialCategory(){
  const input=$('materialCategoryName'),name=input?.value.trim();if(!name)return;
  if(materialCatalog.some(c=>c.name.toLowerCase()===name.toLowerCase())){alert('Diese Kategorie gibt es bereits.');return;}
  materialCatalog.push({name,folders:[],items:[]});persistMaterialCatalog();input.value='';materialManagerPath=[];renderMaterialManager();
}
function addMaterialToCatalog(){
  const category=$('materialManagerCategory')?.value,name=$('materialName')?.value.trim(),unit=$('materialUnit')?.value.trim();
  const cat=materialCatalog.find(c=>c.name===category);if(!cat){alert('Bitte zuerst eine Kategorie anlegen.');return;}if(!name){alert('Bitte einen Materialnamen eingeben.');return;}
  if(cat.items.some(x=>x.name.toLowerCase()===name.toLowerCase())){alert('Dieses Material gibt es in der Kategorie bereits.');return;}
  cat.items.push({name,unit});persistMaterialCatalog();$('materialName').value='';$('materialUnit').value='';renderMaterialManagerList();
}
function openMaterialPicker(){
  openTagelohnMaterialPopup(label=>addReportListEntry('reportMaterialsEntries',label));
}

function persistCustomers(){localStorage.tagelohnCustomers=JSON.stringify(customers)}
function syncCustomerEmail(data){
  const customer=customers.find(c=>c.name===String(data?.contractor||'').trim());
  const email=String(data?.email||'').trim();
  if(customer && email!==String(customer.email||'')){customer.email=email;persistCustomers();renderCustomers();}
}

// E-Mail kann erst beim Kundentermin erfragt werden: direkt beim Eingeben in den
// Stammdaten sichern, nicht erst beim Erstellen der PDF.
document.addEventListener('change',event=>{
  if(event.target?.id!=='summaryCustomerEmail')return;
  const customer=customers.find(c=>c.name===contractorName());
  if(!customer)return;
  customer.email=String(event.target.value||'').trim();
  persistCustomers();
  renderCustomers();
});
function persistServices(){localStorage.tagelohnServices=JSON.stringify(services)}
let reportServices=JSON.parse(localStorage.tagesberichtServices||'null');
if(!Array.isArray(reportServices)) reportServices=[];
function persistReportServices(){localStorage.tagesberichtServices=JSON.stringify(reportServices)}
let materialCatalog=JSON.parse(localStorage.tagesberichtMaterials||'null');
if(!Array.isArray(materialCatalog))materialCatalog=[];
// Grundsortiment KG und KG 2000 automatisch ergänzen. Vorhandene Stammdaten bleiben erhalten.
{
  const kgItems=[
    ['Rohr','m'],['Bogen 15°','Stk'],['Bogen 30°','Stk'],['Bogen 45°','Stk'],['Bogen 67°','Stk'],['Bogen 87°','Stk'],
    ['Abzweig 45°','Stk'],['Abzweig 87°','Stk'],['Doppelabzweig 45°','Stk'],['Überschiebmuffe','Stk'],['Muffenstopfen','Stk'],['Kappe','Stk'],
    ['Reinigungsrohr','Stk'],['Reinigungsrohr mit Deckel','Stk'],['Reduzierstück','Stk'],['Übergang KG auf Steinzeug – Spitzende','Stk'],
    ['Übergang KG auf Steinzeug – Muffe','Stk'],['Schachtfutter','Stk'],['Lippendichtung / Ersatzdichtring','Stk'],['Gleitmittel','Stk']
  ].map(([name,unit])=>({name,unit}));
  const kg2000Items=[
    ['Rohr','m'],['Bogen 15°','Stk'],['Bogen 30°','Stk'],['Bogen 45°','Stk'],['Bogen 67°','Stk'],['Bogen 87°','Stk'],
    ['Abzweig 45°','Stk'],['Abzweig 87°','Stk'],['Doppelabzweig 45°','Stk'],['Überschiebmuffe','Stk'],['Muffenstopfen','Stk'],['Kappe','Stk'],
    ['Reinigungsrohr','Stk'],['Reinigungsrohr mit Deckel','Stk'],['Reduzierstück','Stk'],['Übergang KG 2000 auf Steinzeug – Spitzende','Stk'],
    ['Übergang KG 2000 auf Steinzeug – Muffe','Stk'],['Schachtfutter','Stk'],['Lippendichtung / Ersatzdichtring','Stk'],['Gleitmittel','Stk']
  ].map(([name,unit])=>({name,unit}));
  if(!materialCatalog.some(c=>/^kg$/i.test(String(c.name||'').trim())))materialCatalog.push({name:'KG',items:kgItems});
  if(!materialCatalog.some(c=>/^kg\s*2000$/i.test(String(c.name||'').trim())))materialCatalog.push({name:'KG 2000',items:kg2000Items});
  // Bereits gespeicherte ältere Kataloge ebenfalls auf die gewünschte Bezeichnung umstellen.
  materialCatalog.forEach(cat=>(cat.items||[]).forEach(entry=>{
    if(/^(kg\s*2000[- ]?)?rohr mit muffe$/i.test(String(entry.name||'').trim()) || /^kg[- ]?rohr mit muffe$/i.test(String(entry.name||'').trim())){
      entry.name='Rohr';entry.unit='m';
    }
  }));
  localStorage.tagesberichtMaterials=JSON.stringify(materialCatalog);
}

// Schachtmaterialien als bearbeitbare Stammdaten-Kategorien bereitstellen.
{
 const defaults=[
  ['Hausanschlussschacht',[['Schachtunterteil mit Gerinne','Stk'],['Schachtring 25 cm','Stk'],['Schachtring 50 cm','Stk'],['Schachtring 100 cm','Stk'],['Schachtkonus','Stk'],['Übergangsplatte','Stk'],['Abdeckplatte','Stk'],['Ausgleichsring','Stk'],['Schachtabdeckung / Schachtdeckel','Stk'],['Auflagering','Stk'],['Steigeisen','Stk'],['Schachtdichtung','Stk'],['Rohranschluss / Dichtung','Stk'],['Schachtfutter','Stk']]],
  ['Sickerschacht',[['Sickerring gelocht','Stk'],['Sickerring ungelocht','Stk'],['Schachtring','Stk'],['Schachtring mit Boden','Stk'],['Konus','Stk'],['Abdeckplatte','Stk'],['Schachtabdeckung Klasse A','Stk'],['Schachtabdeckung Klasse B','Stk'],['Schachtabdeckung Klasse D','Stk'],['Prallplatte','Stk'],['Zulaufanschluss','Stk'],['Kernbohrung','Stk'],['Dichtung / Dichteinsatz','Stk'],['Filterkies','t'],['Feinkies','t'],['Filtersand','t']]],
  ['Uponorschacht',[['Schachtboden DN 400 · 1 Zulauf DN 150','Stk'],['Schachtboden DN 400 · 3 Zuläufe DN 100','Stk'],['Schachtboden DN 400 · 3 Zuläufe DN 150','Stk'],['Steigrohr 50 cm','Stk'],['Steigrohr 80 cm','Stk'],['Steigrohr 100 cm','Stk'],['Steigrohr 125 cm','Stk'],['Steigrohr 150 cm','Stk'],['Steigrohr 200 cm','Stk'],['Kunststoff-Abdeckkappe A15','Stk'],['Teleskopabdeckung B125','Stk'],['Teleskopabdeckung D400','Stk'],['Schachtabdeckung DN 400','Stk'],['Ersatzdichtmanschette DN 400','Stk'],['Dichtung','Stk'],['Anschlussdichtung','Stk'],['Übergangsstück','Stk']]]
 ];
 let changed=false;
 defaults.forEach(([name,items])=>{if(!materialCatalog.some(c=>String(c.name||'').toLowerCase()===name.toLowerCase())){materialCatalog.push({name,items:items.map(([n,u])=>({name:n,unit:u}))});changed=true;}});
 if(changed&&typeof persistMaterialCatalog==='function')persistMaterialCatalog();
}
// Flexible Hauptordner: vorhandene Bereiche werden ohne Datenverlust in passende Oberordner einsortiert.
function ensureCatalogFolder(name){
 let folder=materialCatalog.find(x=>String(x.name||'').trim().toLowerCase()===name.toLowerCase());
 if(!folder){folder={name,folders:[],items:[]};materialCatalog.push(folder);}
 folder.folders=Array.isArray(folder.folders)?folder.folders:[];folder.items=Array.isArray(folder.items)?folder.items:[];
 return folder;
}
function moveCatalogRootsInto(parentName,names){
 const parent=ensureCatalogFolder(parentName);
 names.forEach(name=>{
  const idx=materialCatalog.findIndex(x=>x!==parent&&String(x.name||'').trim().toLowerCase()===name.toLowerCase());
  if(idx<0)return;
  const child=materialCatalog.splice(idx,1)[0];
  if(!parent.folders.some(x=>String(x.name||'').trim().toLowerCase()===name.toLowerCase()))parent.folders.push(child);
 });
}
moveCatalogRootsInto('Kanal',['KG','KG 2000']);
moveCatalogRootsInto('Schächte',['Hausanschlussschacht','Sickerschacht','Uponorschacht']);

// Vom Nutzer festgelegte Schacht-Grundsortimente und Sackware.
{
 const findCatalogCategory=(nodes,categoryName)=>{
  for(const node of (nodes||[])){
   if(String(node.name||'').trim().toLowerCase()===categoryName.toLowerCase()) return node;
   const nested=findCatalogCategory(node.folders,categoryName);
   if(nested) return nested;
  }
  return null;
 };
 const replaceItems=(categoryName,items)=>{
  const cat=findCatalogCategory(materialCatalog,categoryName);
  if(!cat)return;
  const makeItems=()=>items.map(([name,unit])=>({name,unit}));
  // Schachtmaterialien gehören in die jeweilige DN-Auswahl, nicht nur in den übergeordneten Schachtordner.
  const dnFolders=[];
  const collectDnFolders=(node)=>{
   (node.folders||[]).forEach(folder=>{
    if(/^DN\s*\d+/i.test(String(folder.name||'').trim())) dnFolders.push(folder);
    collectDnFolders(folder);
   });
  };
  collectDnFolders(cat);
  if(dnFolders.length){
   // Keine Materialien auf der Ebene des Schacht-Hauptordners anzeigen.
   cat.items=[];
   dnFolders.forEach(folder=>{folder.items=makeItems();});
  } else {
   cat.items=makeItems();
  }
 };
 replaceItems('Hausanschlussschacht',[
  ['Bodenteil mit Gerinne','Stk'],['Bodenteil geschlossen','Stk'],['Ring 25 cm','Stk'],['Ring 50 cm','Stk'],
  ['Konus 30 cm','Stk'],['Konus 60 cm','Stk'],['Abdeckung Kl. D','Stk'],['Abdeckung Kl. C','Stk'],
  ['Abdeckung Kl. B','Stk'],['Abdeckung Kl. A','Stk'],['Auflagering 4 cm','Stk'],['Auflagering 6 cm','Stk'],
  ['Auflagering 8 cm','Stk'],['Auflagering 10 cm','Stk'],['Auflagering 12 cm','Stk']
 ]);
 replaceItems('Sickerschacht',[
  ['Sickerring 25 cm','Stk'],['Sickerring 50 cm','Stk'],['Konus 30 cm','Stk'],['Konus 60 cm','Stk'],
  ['Abdeckung Kl. D','Stk'],['Abdeckung Kl. C','Stk'],['Abdeckung Kl. B','Stk'],['Abdeckung Kl. A','Stk'],
  ['Auflagering 4 cm','Stk'],['Auflagering 6 cm','Stk'],['Auflagering 8 cm','Stk'],['Auflagering 10 cm','Stk'],
  ['Auflagering 12 cm','Stk'],['Drainageflies','qm'],['Drainagekiesel','to'],['Drainagekiesel','cbm'],['Drainagerohr','m']
 ]);
 // Sickerschacht ebenfalls nach DN aufteilen: DN 800 und DN 1000 auswählbar.
 {
  const sickerschacht=findCatalogCategory(materialCatalog,'Sickerschacht');
  if(sickerschacht){
   sickerschacht.folders=Array.isArray(sickerschacht.folders)?sickerschacht.folders:[];
   ['DN 800','DN 1000'].forEach(dn=>{
    let folder=sickerschacht.folders.find(x=>String(x.name||'').trim().toLowerCase()===dn.toLowerCase());
    if(!folder){folder={name:dn,folders:[],items:[]};sickerschacht.folders.push(folder);}
    folder.items=[
     ['Sickerring 25 cm','Stk'],['Sickerring 50 cm','Stk'],['Konus 30 cm','Stk'],['Konus 60 cm','Stk'],
     ['Abdeckung Kl. D','Stk'],['Abdeckung Kl. C','Stk'],['Abdeckung Kl. B','Stk'],['Abdeckung Kl. A','Stk'],
     ['Auflagering 4 cm','Stk'],['Auflagering 6 cm','Stk'],['Auflagering 8 cm','Stk'],['Auflagering 10 cm','Stk'],
     ['Auflagering 12 cm','Stk'],['Drainageflies','qm'],['Drainagekiesel','to'],['Drainagekiesel','cbm'],['Drainagerohr','m']
    ].map(([name,unit])=>({name,unit}));
   });
   sickerschacht.items=[];
  }
 }
 replaceItems('Uponorschacht',[
  ['Schachtboden DN 400 · 1 Zulauf DN 150','Stk'],['Schachtboden DN 400 · 3 Zuläufe DN 100','Stk'],
  ['Schachtboden DN 400 · 3 Zuläufe DN 150','Stk'],['Steigrohr 50 cm','Stk'],['Steigrohr 80 cm','Stk'],
  ['Steigrohr 100 cm','Stk'],['Steigrohr 125 cm','Stk'],['Steigrohr 150 cm','Stk'],['Steigrohr 200 cm','Stk'],
  ['Kunststoff-Abdeckkappe A15','Stk'],['Teleskopabdeckung B125','Stk'],['Teleskopabdeckung D400','Stk'],
  ['Schachtabdeckung DN 400','Stk'],['Kontrollschacht D400','Stk']
 ]);
 let sack=materialCatalog.find(x=>String(x.name||'').trim().toLowerCase()==='sackware');
 if(!sack){sack={name:'Sackware',folders:[],items:[]};materialCatalog.push(sack);}
 sack.items=[['Zement 25 kg','Sack'],['Estrichbeton 25 kg','Sack'],['Zementmörtel 25 kg','Sack'],['Schacht & Sielbaumörtel 25 kg','Sack'],['Fugenmörtel 25 kg','Sack']].map(([name,unit])=>({name,unit}));
 localStorage.tagesberichtMaterials=JSON.stringify(materialCatalog);
}

// Gemeinsame Grundausstattung für jede DN-Größe in KG und KG 2000.
const sharedKgDnMaterials=[
 ['Rohr','m'],['Bogen 15°','Stk'],['Bogen 30°','Stk'],['Bogen 45°','Stk'],['Bogen 87°','Stk'],
 ['Überschiebmuffe','Stk'],['Doppelmuffe','Stk'],['Abzweiger 45°','Stk'],['Abzweiger 87°','Stk'],
 ['Reduzierung','Stk'],['Muffenstopfen','Stk'],['Kappe','Stk'],['Übergang KGUSM','Stk'],
 ['Übergang KGUS','Stk'],['Ersatzdichtung','Stk'],['Gleitmittel','Stk']
];
function seedSharedKgDnFolder(folder){
 folder.folders=Array.isArray(folder.folders)?folder.folders:[];
 folder.items=Array.isArray(folder.items)?folder.items:[];
 sharedKgDnMaterials.forEach(([name,unit])=>{
  const existing=folder.items.find(item=>String(item.name||'').trim().toLowerCase()===name.toLowerCase());
  if(existing) existing.unit=unit;
  else folder.items.push({name,unit});
 });
}
function seedKgDnFolders(node){
 (node.folders||[]).forEach(folder=>{
  if(/^DN\s*\d+/i.test(String(folder.name||'').trim())) seedSharedKgDnFolder(folder);
  seedKgDnFolders(folder);
 });
}
function seedAllKgDnFolders(){
 const kanal=materialCatalog.find(x=>String(x.name||'').trim().toLowerCase()==='kanal');
 (kanal?.folders||[]).forEach(branch=>{
  if(/^kg(?:\s*2000)?$/i.test(String(branch.name||'').trim())) seedKgDnFolders(branch);
 });
}
seedAllKgDnFolders();

// KG 2000 erhält exakt dieselben DN-Auswahlordner wie KG.
{
 const kanal=materialCatalog.find(x=>String(x.name||'').trim().toLowerCase()==='kanal');
 const kg=kanal?.folders?.find(x=>/^kg$/i.test(String(x.name||'').trim()));
 const kg2000=kanal?.folders?.find(x=>/^kg\s*2000$/i.test(String(x.name||'').trim()));
 if(kg && kg2000){
  kg.folders=Array.isArray(kg.folders)?kg.folders:[];
  kg2000.folders=Array.isArray(kg2000.folders)?kg2000.folders:[];
  const dnNames=kg.folders.filter(x=>/^DN\s*\d+/i.test(String(x.name||'').trim())).map(x=>String(x.name).trim());
  dnNames.forEach(dn=>{
   let target=kg2000.folders.find(x=>String(x.name||'').trim().toLowerCase()===dn.toLowerCase());
   if(!target){target={name:dn,folders:[],items:[]};kg2000.folders.push(target);}
   seedSharedKgDnFolder(target);
   target.items=target.items.filter(item=>String(item.name||'').trim().toLowerCase()!=='gleitmittel');
  });
  // Auf der KG-2000-Hauptebene dürfen keine Materialien stehen.
  kg2000.items=[];
 }
}

// Gleitmittel liegt zentral unter "Kanal > KG Zubehör", nicht mehr in KG-/KG-2000-DN-Ordnern.
{
 const kanal=materialCatalog.find(x=>String(x.name||'').trim().toLowerCase()==='kanal');
 if(kanal){
  kanal.folders=Array.isArray(kanal.folders)?kanal.folders:[];
  const removeGleitmittel=node=>{
   node.items=Array.isArray(node.items)?node.items.filter(item=>String(item.name||'').trim().toLowerCase()!=='gleitmittel'):[];
   (node.folders||[]).forEach(removeGleitmittel);
  };
  kanal.folders.forEach(branch=>{
   if(/^kg(?:\s*2000)?$/i.test(String(branch.name||'').trim())) removeGleitmittel(branch);
  });
  let zubehoer=kanal.folders.find(x=>String(x.name||'').trim().toLowerCase()==='kg zubehör');
  if(!zubehoer){zubehoer={name:'KG Zubehör',folders:[],items:[]};kanal.folders.push(zubehoer);}
  zubehoer.items=[{name:'Gleitmittel',unit:'Stk'}];
  zubehoer.folders=Array.isArray(zubehoer.folders)?zubehoer.folders:[];
 }
}
// Feste, geraeteuebergreifende Grundsortimente: werden bei jedem Start in den lokalen Katalog eingemischt.
{
 const findNode=(nodes,name)=>{
  for(const node of (nodes||[])){
   if(String(node.name||'').trim().toLowerCase()===name.toLowerCase()) return node;
   const nested=findNode(node.folders,name);
   if(nested)return nested;
  }
  return null;
 };
 const ensureNode=(parent,name)=>{
  parent.folders=Array.isArray(parent.folders)?parent.folders:[];
  let node=parent.folders.find(x=>String(x.name||'').trim().toLowerCase()===name.toLowerCase());
  if(!node){node={name,folders:[],items:[]};parent.folders.push(node);}
  node.folders=Array.isArray(node.folders)?node.folders:[];
  node.items=Array.isArray(node.items)?node.items:[];
  return node;
 };
 const kanal=ensureNode({folders:materialCatalog},'Kanal');
 const kg=ensureNode(kanal,'KG');
 const kg2000=ensureNode(kanal,'KG 2000');
 const dnNames=['DN 110','DN 125','DN 150','DN 200'];
 const kgMaterials=[
  ['Rohr','m'],['Bogen 15°','Stk'],['Bogen 30°','Stk'],['Bogen 45°','Stk'],['Bogen 87°','Stk'],
  ['Überschiebmuffe','Stk'],['Doppelmuffe','Stk'],['Abzweiger 45°','Stk'],['Abzweiger 87°','Stk'],
  ['Reduzierung','Stk'],['Muffenstopfen','Stk'],['Kappe','Stk'],['Übergang KGUSM','Stk'],
  ['Übergang KGUS','Stk'],['Ersatzdichtung','Stk']
 ];
 const standardNames=new Set([
  ...kgMaterials.map(x=>x[0].toLowerCase()),'gleitmittel','bogen 67°','abzweig 45°','abzweig 87°',
  'doppelabzweig 45°','reinigungsrohr','reinigungsrohr mit deckel','reduzierstück',
  'übergang kg auf steinzeug – spitzende','übergang kg auf steinzeug – muffe',
  'übergang kg 2000 auf steinzeug – spitzende','übergang kg 2000 auf steinzeug – muffe',
  'schachtfutter','lippendichtung / ersatzdichtring'
 ]);
 const fillDn=(branch)=>{
  branch.items=Array.isArray(branch.items)?branch.items:[];
  branch.items=branch.items.filter(item=>!standardNames.has(String(item.name||'').trim().toLowerCase()));
  kgMaterials.forEach(([name,unit])=>branch.items.push({name,unit}));
 };
 dnNames.forEach(dn=>{
  fillDn(ensureNode(kg,dn));
  fillDn(ensureNode(kg2000,dn));
 });
 // "Abzweiger" bleibt als eigener Ordner neben den DN-Auswahlen erhalten.
 ensureNode(kg,'Abzweiger');
 ensureNode(kg2000,'Abzweiger');
 kg.items=[]; kg2000.items=[];
 const zubehoer=ensureNode(kanal,'KG Zubehör');
 zubehoer.items=[{name:'Gleitmittel',unit:'Stk'}];

 const schaechte=ensureNode({folders:materialCatalog},'Schächte');
 const haus=ensureNode(schaechte,'Hausanschlussschacht');
 const sicker=ensureNode(schaechte,'Sickerschacht');
 const uponor=ensureNode(schaechte,'Uponorschacht');
 const hausItems=[
  ['Bodenteil mit Gerinne','Stk'],['Bodenteil geschlossen','Stk'],['Ring 25 cm','Stk'],['Ring 50 cm','Stk'],
  ['Konus 30 cm','Stk'],['Konus 60 cm','Stk'],['Abdeckung Kl. D','Stk'],['Abdeckung Kl. C','Stk'],
  ['Abdeckung Kl. B','Stk'],['Abdeckung Kl. A','Stk'],['Auflagering 4 cm','Stk'],['Auflagering 6 cm','Stk'],
  ['Auflagering 8 cm','Stk'],['Auflagering 10 cm','Stk'],['Auflagering 12 cm','Stk']
 ];
 const sickerItems=[
  ['Sickerring 25 cm','Stk'],['Sickerring 50 cm','Stk'],['Konus 30 cm','Stk'],['Konus 60 cm','Stk'],
  ['Abdeckung Kl. D','Stk'],['Abdeckung Kl. C','Stk'],['Abdeckung Kl. B','Stk'],['Abdeckung Kl. A','Stk'],
  ['Auflagering 4 cm','Stk'],['Auflagering 6 cm','Stk'],['Auflagering 8 cm','Stk'],['Auflagering 10 cm','Stk'],
  ['Auflagering 12 cm','Stk'],['Drainageflies','qm'],['Drainagekiesel','to'],['Drainagekiesel','cbm'],['Drainagerohr','m']
 ];
 const setExact=(node,items)=>{
  node.items=items.map(([name,unit])=>({name,unit}));
 };
 ['DN 800','DN 1000'].forEach(dn=>{
  setExact(ensureNode(haus,dn),hausItems);
  setExact(ensureNode(sicker,dn),sickerItems);
 });
 haus.items=[];sicker.items=[];
 setExact(uponor,[
  ['Schachtboden DN 400 · 1 Zulauf DN 150','Stk'],['Schachtboden DN 400 · 3 Zuläufe DN 100','Stk'],
  ['Schachtboden DN 400 · 3 Zuläufe DN 150','Stk'],['Steigrohr 50 cm','Stk'],['Steigrohr 80 cm','Stk'],
  ['Steigrohr 100 cm','Stk'],['Steigrohr 125 cm','Stk'],['Steigrohr 150 cm','Stk'],['Steigrohr 200 cm','Stk'],
  ['Kunststoff-Abdeckkappe A15','Stk'],['Teleskopabdeckung B125','Stk'],['Teleskopabdeckung D400','Stk'],
  ['Schachtabdeckung DN 400','Stk'],['Kontrollschacht D400','Stk']
 ]);
 let sack=findNode(materialCatalog,'Sackware');
 if(!sack){sack={name:'Sackware',folders:[],items:[]};materialCatalog.push(sack);}
 setExact(sack,[
  ['Zement 25 kg','Sack'],['Estrichbeton 25 kg','Sack'],['Zementmörtel 25 kg','Sack'],
  ['Schacht & Sielbaumörtel 25 kg','Sack'],['Fugenmörtel 25 kg','Sack']
 ]);
 localStorage.tagesberichtMaterials=JSON.stringify(materialCatalog);
}

localStorage.tagesberichtMaterials=JSON.stringify(materialCatalog);
function persistMaterialCatalog(){localStorage.tagesberichtMaterials=JSON.stringify(materialCatalog)}
function persistEmployees(){localStorage.tagelohnEmployees=JSON.stringify(employees)}
function openServices(){renderServices();show('services')}
function renderServices(){
  const l=$('serviceList'); l.innerHTML='';
  services.forEach((name,i)=>{
    const d=document.createElement('div'); d.className='serviceRow';
    d.innerHTML=`<input class="serviceEdit" value="${esc(name)}" aria-label="Leistung">`;
    const input=d.querySelector('.serviceEdit');
    const saveEdit=()=>{
      const value=input.value.trim();
      if(!value || value===services[i]) return;
      if(services.some((x,j)=>j!==i&&x.toLowerCase()===value.toLowerCase())){input.value=services[i];alert('Diese Leistung gibt es bereits.');return;}
      services[i]=value; persistServices();
    };
    input.addEventListener('change',saveEdit);
    input.addEventListener('blur',saveEdit);
    enableSwipeDelete(d,()=>{services.splice(i,1);persistServices();renderServices();});
    l.append(d);
  });
  if(!services.length)l.innerHTML='<div class="empty">Noch keine Leistungen angelegt.</div>';
}
function addService(){
  const value=$('serviceName').value.trim();
  if(!value){alert('Bitte eine Bezeichnung eingeben.');return}
  if(services.some(s=>s.toLowerCase()===value.toLowerCase())){alert('Diese Leistung gibt es bereits.');return}
  services.push(value);persistServices();$('serviceName').value='';renderServices();
}

function openReportServices(){renderReportServices();show('reportServices')}
function renderReportServices(){
  const l=$('reportServiceList'); if(!l)return; l.innerHTML='';
  reportEmployeeRoles.forEach((name,i)=>{
    const d=document.createElement('div'); d.className='serviceRow';
    d.innerHTML=`<input class="serviceEdit" value="${esc(name)}" aria-label="Funktion">`;
    const input=d.querySelector('.serviceEdit');
    const saveEdit=()=>{
      const value=input.value.trim();
      if(!value || value===reportEmployeeRoles[i]) return;
      if(reportEmployeeRoles.some((x,j)=>j!==i&&x.toLowerCase()===value.toLowerCase())){input.value=reportEmployeeRoles[i];alert('Diese Funktion gibt es bereits.');return;}
      reportEmployeeRoles[i]=value; persistReportRoles();
    };
    input.addEventListener('change',saveEdit); input.addEventListener('blur',saveEdit);
    enableSwipeDelete(d,()=>{reportEmployeeRoles.splice(i,1);persistReportRoles();renderReportServices();});
    l.append(d);
  });
  if(!reportEmployeeRoles.length)l.innerHTML='<div class="empty">Noch keine Funktionen angelegt.</div>';
}
function addReportService(){
  const value=$('reportServiceName').value.trim();
  if(!value){alert('Bitte eine Bezeichnung eingeben.');return}
  if(reportEmployeeRoles.some(s=>s.toLowerCase()===value.toLowerCase())){alert('Diese Funktion gibt es bereits.');return}
  reportEmployeeRoles.push(value);persistReportRoles();$('reportServiceName').value='';renderReportServices();
}
let previousScreen='home';
const tagelohnHeadingScreens = new Set([
  'archive','customers','services','employeeManager',
  'editor','summaryScreen','tagelohnPdfPreview','signatureScreen'
]);
function ensureTagelohnPageHeading(id){
  const screen=$(id);
  if(!screen)return;
  if(id==='tagelohnHome'){
    const homeTitle=screen.querySelector('.moduleHeader h2');
    if(homeTitle)homeTitle.textContent='Tagelohn';
    return;
  }
  if(!tagelohnHeadingScreens.has(id))return;
  if(screen.querySelector(':scope > .tagelohnPageHeading'))return;
  const heading=document.createElement('div');
  heading.className='tagelohnPageHeading';
  heading.textContent='Tagelohn';
  screen.insertBefore(heading,screen.firstChild);
}
const tagesberichtHeadingScreens = new Set([
  'tagesbericht','tagesberichtEmployees','tagesberichtWorks','tagesberichtSummary'
]);
function ensureTagesberichtPageHeading(id){
  const screen=$(id);
  if(!screen)return;
  if(id==='tagesberichtHome'){
    const homeTitle=screen.querySelector('.moduleHeader h2');
    if(homeTitle)homeTitle.textContent='Tagesbericht';
    return;
  }
  if(!tagesberichtHeadingScreens.has(id))return;
  let heading=screen.querySelector(':scope > .tagesberichtPageHeading');
  if(!heading){
    heading=document.createElement('div');
    heading.className='tagelohnPageHeading tagesberichtPageHeading';
    screen.insertBefore(heading,screen.firstChild);
  }
  // Auf der Zusammenfassungsseite steht die Bezeichnung direkt in der Hauptüberschrift.
  // Bestehende Überschriften ebenfalls aktualisieren, damit ältere DOM-Zustände nicht bleiben.
  heading.textContent=id==='tagesberichtSummary'?'Tagesbericht Zusammenfassung':'Tagesbericht';
}
function show(id, options={}){
  // Das Unterschriften-Popup darf beim Bildschirmwechsel niemals offen bleiben.
  const reportModal=document.getElementById('reportSignatureModal');
  if(reportModal){
    reportModal.classList.remove('open');
    reportModal.setAttribute('aria-hidden','true');
    reportModal.style.display='none';
  }
  const current=document.querySelector('.screen.active')?.id;
  if(current && current!==id){
    if(options.replaceHistory){
      navigationHistory=navigationHistory.slice(0,-1);
    }else{
      navigationHistory.push(current);
    }
    previousScreen=current;
  }
  document.querySelectorAll('.screen').forEach(x=>x.classList.remove('active'));
  const screen=$(id);
  if(screen) screen.classList.add('active');
  ensureTagelohnPageHeading(id);
  ensureTagesberichtPageHeading(id);
  // Beim Öffnen immer die aktuelle Nachweisliste neu aufbauen.
  if(id==='tagelohnHome' && typeof renderTagelohnHome==='function'){
    renderTagelohnHome();
  }

  const nav=document.getElementById('appNav');
  if(nav) nav.style.display=(id==='home')?'none':'flex';

  document.body.classList.toggle('home-screen',id==='home');
  // PDF-Vorschau nutzt bewusst den nativen Dokument-Scroll von iOS Safari.
  document.body.classList.toggle('pdf-preview-mode',id==='tagelohnPdfPreview');
  const tagelohnIds=['tagelohnHome','archive','customers','services','employeeManager','reportServices','editor','summaryScreen','signatureScreen'];
  document.body.classList.toggle('tagelohn-clean',tagelohnIds.includes(id));
  scrollTo(0,0);
}

function goBackOneStep(){
  const current=document.querySelector('.screen.active')?.id;
  if(current==='tagesberichtSummary' && window.currentSavedTagesbericht){
    window.currentSavedTagesbericht=null;
    show('tagesberichtHome',{replaceHistory:true});renderTagesberichtArchive();return;
  }
  if(current==='tagesberichtHome'){
    if(selectedReportProject){selectedReportProject=null;renderTagesberichtArchive();return;}
    if(selectedReportCustomer){selectedReportCustomer=null;renderTagesberichtArchive();return;}
    show('home',{replaceHistory:true});return;
  }

  // Tagesbericht hat seinen eigenen, festen Schrittverlauf.
  // Dadurch kann die globale Tagelohn-Historie nicht mehr dazwischenfunken.
  if(current==='tagesberichtSummary'){ show('tagesberichtWorks',{replaceHistory:true}); return; }
  if(current==='tagesberichtWorks'){ show('tagesberichtEmployees',{replaceHistory:true}); return; }
  if(current==='tagesberichtEmployees'){ show('tagesbericht',{replaceHistory:true}); return; }
  if(current==='tagesbericht'){ navigationHistory=[]; show('home',{replaceHistory:true}); return; }

  // Im Archiv immer genau eine Ebene zurück.
  if(current==='archive'){
    if(archiveSelectedProject){
      archiveSelectedProject=null;
      render();
      return;
    }
    if(archiveSelectedContractor){
      archiveSelectedContractor=null;
      render();
      return;
    }
    documentSendMode=false;
    show('tagelohnHome');
    return;
  }

  // Nach dem Unterschreiben führt „Zurück“ aus der Zusammenfassung
  // direkt zurück zu den Baustellendokumenten – niemals erneut ins Signaturfeld.
  if(current==='summaryScreen' && hasSignature()){
    navigationHistory=[];
    render();
    show('archive',{replaceHistory:true});
    return;
  }

  // Falls man das Unterschriftenfeld ohne Speichern verlässt, ebenfalls
  // den vorgesehenen Zurück-Schritt aus dem Signaturablauf verwenden.
  if(current==='signatureScreen'){
    show('summaryScreen',{replaceHistory:true});
    renderSummary();
    updateTagelohnSummarySignatureStatus();
    return;
  }

  // Feste, fachliche Zurück-Reihenfolge statt des zuletzt besuchten Screens.
  // So landet „Zurück“ immer im vorgesehenen vorherigen Arbeitsschritt,
  // auch wenn zwischendurch andere Bereiche geöffnet wurden.
  const previousStep = {
    managementHome: 'home',
    employeeManager: 'managementHome',
    services: 'managementHome',
    reportServices: 'managementHome',
    materialManager: 'managementHome',
    tagelohnHome: 'home',
    editor: editingReportIndex!==null ? 'archive' : 'tagelohnHome',
    summaryScreen: 'editor',
    tagelohnPdfPreview: 'summaryScreen',
    signatureScreen: 'summaryScreen'
  };
  if(current==='editor' && editingReportIndex!==null) render();
  if(current==='customers'){
    const target = customersReturnScreen && customersReturnScreen!=='customers'
      ? customersReturnScreen : 'managementHome';
    show(target,{replaceHistory:true});
    return;
  }
  if(previousStep[current]){
    show(previousStep[current],{replaceHistory:true});
    return;
  }

  // Unbekannte bzw. neu hinzugekommene Seiten fallen auf den Bereich zurück,
  // aus dem der jeweilige Arbeitsablauf fachlich gestartet wird – nicht auf
  // einen beliebigen Eintrag aus der Browser-/Besuchshistorie.
  if(current==='archive'){
    show('tagelohnHome',{replaceHistory:true});
    return;
  }
  if(current==='tagesberichtHome'){
    show('home',{replaceHistory:true});
    return;
  }
  show('home',{replaceHistory:true});
}
function today(){const d=new Date();const y=d.getFullYear();const m=String(d.getMonth()+1).padStart(2,'0');const day=String(d.getDate()).padStart(2,'0');return `${y}-${m}-${day}`}
function formatLongDate(value){
  if(!value)return '';
  const m=String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!m)return formatDate(value)||value;
  const d=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));
  const weekdays=['Sonntag','Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag'];
  return `${weekdays[d.getDay()]}, ${m[3]}.${m[2]}.${m[1]}`;
}
function syncDateDisplay(){
  const date=$('date'), display=$('dateDisplay');
  if(date&&display) display.value=formatLongDate(date.value);
}
function esc(v){return String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')}

function renderCustomerSelect(selectedName=''){
  const s=$('contractorSelect');
  // Im Auftraggeber-Popup ausschließlich tatsächlich angelegte Kunden anzeigen.
  // Platzhalter und manuelle Sonderauswahl werden bewusst nicht angeboten.
  s.innerHTML=customers.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  const match=customers.find(c=>c.name===selectedName);
  if(match) s.value=match.id;
  else s.selectedIndex=-1;
  customerChanged();
}
function renderProjectSelect(selectedProject=''){
  const select=$('projectSelect'), manual=$('project');
  if(!select||!manual)return;
  const id=$('contractorSelect')?.value;
  const c=customers.find(x=>x.id===id);
  const projects=Array.isArray(c?.projects)?c.projects:[];
  // Im Tagelohn-Auswahlfeld nur bereits angelegte Bauvorhaben anbieten.
  // Neue Bauvorhaben werden ausschließlich über „Kunden verwalten“ angelegt.
  const available=[...projects];
  // Bereits gespeicherte ältere/freie Einträge bleiben beim Bearbeiten auswählbar,
  // erzeugen aber keine zusätzliche Aktion „Neues Bauvorhaben eingeben“.
  if(selectedProject && !available.includes(selectedProject)) available.push(selectedProject);
  select.innerHTML='<option value=""></option>'+available.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join('');
  select.value=selectedProject&&available.includes(selectedProject)?selectedProject:'';
  manual.value=select.value;
  manual.style.display='none';
}
function projectChanged(){
  const v=$('projectSelect').value;
  $('project').value=v;
  $('project').style.display='none';
}
function customerChanged(){
  const id=$('contractorSelect').value;
  if(!id)return;
  if(id==='__manual__'){
    const current=$('contractorSelect').dataset.manualName||'';
    $('contractorSelect').dataset.manualName=current;
    renderProjectSelect($('project')?.value||'');
    return;
  }
  const c=customers.find(x=>x.id===id); if(!c)return;
  $('contractorSelect').dataset.manualName=c.name;
  $('address').value=c.address;
  const summaryEmail=$('summaryCustomerEmail'); if(summaryEmail) summaryEmail.value=c.email||'';
  renderProjectSelect('');
}
function contractorName(){
  const id=$('contractorSelect').value;
  if(id==='__manual__')return $('contractorSelect').dataset.manualName||'';
  const c=customers.find(x=>x.id===id); return c?.name||'';
}
let customersReturnScreen='home';
function openCustomers(){customersReturnScreen=document.querySelector('.screen.active')?.id||'home';renderCustomers();show('customers')}
function renderProjectCustomerSelect(selectedId=''){
  const s=$('projectCustomerSelect'); if(!s)return;
  s.innerHTML=customers.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  if(selectedId)s.value=selectedId;
  renderProjectList();
}
function renderProjectList(){
  const l=$('projectList'); if(!l)return; l.innerHTML='';
  const id=$('projectCustomerSelect').value, c=customers.find(x=>x.id===id);
  if(!c){return;}
  const projects=c.projects||[];
  if(!projects.length){l.innerHTML='<div class="empty">Noch keine Bauvorhaben angelegt.</div>';return;}
  projects.forEach((name,i)=>{
    const d=document.createElement('div'); d.className='projectManageRow';
    d.innerHTML=`<span>${esc(name)}</span><button type="button" aria-label="Bauvorhaben löschen">×</button>`;
    d.querySelector('button').onclick=()=>{if(confirm('Bauvorhaben wirklich löschen?')){c.projects.splice(i,1);persistCustomers();renderProjectList();renderProjectSelect($('project').value||'');}};
    l.append(d);
  });
}
function addProject(){
  const id=$('projectCustomerSelect').value, value=$('projectName').value.trim(), c=customers.find(x=>x.id===id);
  if(!c){alert('Bitte zuerst einen Auftraggeber auswählen.');return}
  if(!value){alert('Bitte ein Bauvorhaben eingeben.');return}
  c.projects=c.projects||[];
  if(c.projects.some(p=>p.toLowerCase()===value.toLowerCase())){alert('Dieses Bauvorhaben gibt es bereits.');return}
  c.projects.push(value);persistCustomers();$('projectName').value='';renderProjectList();
}
function renderCustomers(){
  const l=$('customerList');
  l.innerHTML='';
  if(!customers.length){l.innerHTML='<div class="panel">Noch keine Kunden angelegt.</div>';return}
  customers.forEach(c=>{
    const d=document.createElement('div');d.className='archive';
    const projects=(c.projects||[]);
    d.innerHTML=`<b>${esc(c.name)}</b><small>${esc(c.address).replaceAll('\n','<br>')}</small>${c.email?`<small>${esc(c.email)}</small>`:''}<small>${projects.length} ${projects.length===1?'Bauvorhaben':'Bauvorhaben'}</small><div class="customerCardActions"><button type="button" class="customerEdit">Bearbeiten</button><button type="button" class="del customerDel">Löschen</button></div>`;
    d.querySelector('.customerEdit').onclick=()=>openCustomerEdit(c.id);
    d.querySelector('.customerDel').onclick=()=>{if(confirm('Kunden wirklich löschen?')){customers=customers.filter(x=>x.id!==c.id);persistCustomers();renderCustomers();renderCustomerSelect($('contractorSelect').dataset.manualName||'')}};
    l.append(d);
  });
}

function openCustomerEdit(customerId){
  const customer=customers.find(c=>c.id===customerId); if(!customer)return;
  let draft={name:customer.name,address:customer.address,email:customer.email||'',projects:[...(customer.projects||[])]};
  document.getElementById('customerEditModal')?.remove();
  const overlay=document.createElement('div'); overlay.id='customerEditModal'; overlay.className='customerEditOverlay';
  overlay.innerHTML=`<section class="customerEditDialog" role="dialog" aria-modal="true" aria-labelledby="customerEditTitle">
    <button type="button" class="customerEditClose" aria-label="Schließen">×</button><h2 id="customerEditTitle">Kunden bearbeiten</h2>
    <label>Kundenname<input id="editCustomerName" value="${esc(draft.name)}"></label>
    <label>Anschrift<textarea id="editCustomerAddress">${esc(draft.address)}</textarea></label>
    <label>E-Mail-Adresse (optional)<input id="editCustomerEmail" type="email" value="${esc(draft.email)}" placeholder="name@beispiel.de"></label>
    <div class="customerEditProjects"><h3>Bauvorhaben verwalten</h3><div id="editCustomerProjectList"></div>
      <div class="customerEditAddProject"><input id="editCustomerProjectName" placeholder="Neues Bauvorhaben"><button type="button" id="editCustomerAddProject">Hinzufügen</button></div>
    </div><div class="customerEditActions"><button type="button" id="editCustomerCancel">Abbrechen</button><button type="button" class="primary" id="editCustomerSave">Änderungen speichern</button></div>
  </section>`;
  document.body.append(overlay);
  const close=()=>overlay.remove();
  const drawProjects=()=>{const list=overlay.querySelector('#editCustomerProjectList');list.innerHTML='';if(!draft.projects.length){list.innerHTML='<p class="hint">Noch keine Bauvorhaben angelegt.</p>';return;}draft.projects.forEach((project,index)=>{const row=document.createElement('div');row.className='customerEditProjectRow';const label=document.createElement('span');label.textContent=project;const remove=document.createElement('button');remove.type='button';remove.textContent='Entfernen';remove.onclick=()=>{draft.projects.splice(index,1);drawProjects()};row.append(label,remove);list.append(row)});};
  drawProjects();
  overlay.querySelector('.customerEditClose').onclick=close;overlay.querySelector('#editCustomerCancel').onclick=close;
  overlay.querySelector('#editCustomerAddProject').onclick=()=>{const input=overlay.querySelector('#editCustomerProjectName'),value=input.value.trim();if(!value)return;if(draft.projects.some(p=>p.toLowerCase()===value.toLowerCase())){alert('Dieses Bauvorhaben gibt es bereits.');return}draft.projects.push(value);input.value='';drawProjects()};
  overlay.querySelector('#editCustomerSave').onclick=()=>{
    const name=overlay.querySelector('#editCustomerName').value.trim(),address=overlay.querySelector('#editCustomerAddress').value.trim(),email=overlay.querySelector('#editCustomerEmail').value.trim();
    if(!name||!address){alert('Bitte Kundenname und Anschrift eingeben.');return}
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){alert('Bitte eine gültige E-Mail-Adresse eingeben.');return}
    if(customers.some(c=>c.id!==customerId&&c.name.toLowerCase()===name.toLowerCase())){alert('Ein Kunde mit diesem Namen existiert bereits.');return}
    const oldName=customer.name,oldAddress=customer.address;customer.name=name;customer.address=address;customer.email=email;customer.projects=[...draft.projects];
    // Bereits vorhandene Nachweise an die geänderten Stammdaten anpassen.
    reports.forEach(report=>{if(String(report.contractor||'').trim()===oldName){report.contractor=name;report.address=address;report.email=email;}});
    persistCustomers();save();
    renderCustomers();renderCustomerSelect(name);$('contractorSelect').dataset.manualName=name;$('address').value=address;
    close();
  };
}

function addCustomer(){
  const name=$('customerName').value.trim(),address=$('customerAddress').value.trim(),email=$('customerEmail').value.trim();
  if(!name||!address){alert('Bitte Kundenname und Anschrift eingeben.');return}
  if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){alert('Bitte eine gültige E-Mail-Adresse eingeben.');return}
  const existing=customers.find(c=>c.name.toLowerCase()===name.toLowerCase());
  if(existing){existing.address=address;existing.email=email}else customers.push({id:'c_'+Date.now(),name,address,email,projects:[]});
  persistCustomers();
  $('customerName').value='';$('customerAddress').value='';$('customerEmail').value='';
  renderCustomers();renderCustomerSelect(name);
  $('contractorSelect').dataset.manualName=name;
  $('address').value=address;
  alert('Kunde gespeichert.');
}


function openEmployees(){renderEmployees();show('employeeManager')}
function renderEmployees(){
  const l=$('employeeList'); l.innerHTML='';
  employees.forEach((name,i)=>{
    const d=document.createElement('div'); d.className='serviceRow';
    d.innerHTML=`<input class="employeeEdit" value="${esc(name)}" aria-label="Mitarbeiter">`;
    const input=d.querySelector('.employeeEdit');
    const saveEdit=()=>{
      const value=input.value.trim();
      if(!value || value===employees[i]) return;
      if(employees.some((x,j)=>j!==i&&x.toLowerCase()===value.toLowerCase())){input.value=employees[i];alert('Diesen Mitarbeiter gibt es bereits.');return;}
      employees[i]=value; persistEmployees();
    };
    input.addEventListener('change',saveEdit);
    input.addEventListener('blur',saveEdit);
    enableSwipeDelete(d,()=>{employees.splice(i,1);persistEmployees();renderEmployees();});
    l.append(d);
  });
  if(!employees.length)l.innerHTML='<div class="empty">Noch keine Mitarbeiter angelegt.</div>';
}
function addEmployee(){
  const value=$('employeeName').value.trim();
  if(!value){alert('Bitte einen Namen eingeben.');return}
  if(employees.some(e=>e.toLowerCase()===value.toLowerCase())){alert('Diesen Mitarbeiter gibt es bereits.');return}
  employees.push(value);persistEmployees();$('employeeName').value='';renderEmployees();
}
function employeeOptions(selected=''){
  const current=String(selected||'');
  const options=employees.map(n=>`<option value="${esc(n)}"${n===current?' selected':''}>${esc(n)}</option>`).join('');
  return '<option value="">— Mitarbeiter auswählen —</option>'+options;
}

function serviceOptions(selected=''){
  const current=String(selected||'');
  const options=services.map(s=>`<option value="${esc(s)}"${s===current?' selected':''}>${esc(s)}</option>`).join('');
  return '<option value="">'+'- Leistung -'+'</option>'+options;
}
function timeOptions(selected=''){
  let value=String(selected||'');
  if(value){
    const m=value.match(/^(\d{1,2}):(\d{2})$/);
    if(m){
      let total=Number(m[1])*60+Number(m[2]);
      total=Math.round(total/15)*15;
      if(total>=1440) total=1425;
      value=String(Math.floor(total/60)).padStart(2,'0')+':'+String(total%60).padStart(2,'0');
    }
  }
  let html='<option value="">— Uhrzeit —</option>';
  for(let h=4;h<=21;h++) for(const min of (h===21?[0]:[0,15,30,45])){
    const v=String(h).padStart(2,'0')+':'+String(min).padStart(2,'0');
    html+=`<option value="${v}"${v===value?' selected':''}>${v}</option>`;
  }
  return html;
}
function pauseOptions(selected=0){
  const value=String(selected ?? 0);
  return `<option value="0"${value==='0'?' selected':''}>Keine Pause</option><option value="15"${value==='15'?' selected':''}>15 Minuten</option><option value="30"${value==='30'?' selected':''}>30 Minuten</option><option value="45"${value==='45'?' selected':''}>45 Minuten</option>`;
}
function openServicePicker(kind,onChoose,onCancel,selected=''){
  const list=kind==='report'?reportEmployeeRoles:services;
  let modal=document.getElementById('requiredServicePicker');
  if(!modal){
    modal=document.createElement('div'); modal.id='requiredServicePicker'; modal.className='servicePickerOverlay';
    modal.innerHTML=`<div class="servicePickerDialog" role="dialog" aria-modal="true" aria-labelledby="servicePickerTitle">
      <button type="button" class="servicePickerClose" aria-label="Schließen">×</button>
      <h2 id="servicePickerTitle"></h2><p id="servicePickerHint"></p>
      <div id="requiredServiceButtons" class="servicePickerButtons"></div>
      <div class="servicePickerActions"><button type="button" id="servicePickerCancel" class="secondary">Abbrechen</button></div>
    </div>`;
    document.body.append(modal);
  }
  const isReport=kind==='report';
  modal.querySelector('#servicePickerTitle').textContent=isReport?'Funktion auswählen':'Leistung auswählen';
  modal.querySelector('#servicePickerHint').textContent=isReport?'Bitte die passende Funktion auswählen.':'Bitte die passende Leistung auswählen.';
  const buttons=modal.querySelector('#requiredServiceButtons'); buttons.innerHTML='';
  let chosen=selected;
  list.forEach(value=>{
    const b=document.createElement('button'); b.type='button'; b.className='serviceChoiceButton'+(value===selected?' selected':''); b.textContent=value;
    b.onclick=()=>{chosen=value;modal.classList.remove('open');onChoose(value);};
    buttons.append(b);
  });
  const cancel=()=>{modal.classList.remove('open');onCancel?.();};
  modal.querySelector('#servicePickerCancel').onclick=cancel;
  modal.querySelector('.servicePickerClose').onclick=cancel;
  // Das Fenster bleibt offen, wenn außerhalb des Dialogs getippt wird. Schließen nur über X/Abbrechen.
  if(!list.length){alert(isReport?'Bitte lege zuerst unter Verwaltung eine Funktion für den Tagesbericht an.':'Bitte lege zuerst unter Verwaltung eine Tagelohn-Leistung an.');onCancel?.();return;}
  modal.classList.add('open');
}
function renderEmployeeEntry(e={}){
  const selectedService=e.service||e.activity||'';
  const d=document.createElement('div'); d.className='employee employeeCompact';
  d.innerHTML=`<div class="employeeCompactHead">
    <div class="employeeCompactIdentity"><select class="name" autocomplete="off" aria-label="Mitarbeiter auswählen">${employeeOptions(e.name||'')}</select><span class="employeeCompactService">${esc(selectedService||'Tätigkeit auswählen')}</span></div>
    <label class="employeeHoursLabel">Std.<input class="hours" type="text" inputmode="decimal" autocomplete="off" aria-label="Stunden" placeholder="7,5" value="${String(e.hours??'').replace('.',',')}"></label>
    <button type="button" class="del" aria-label="Mitarbeiter entfernen">×</button>
  </div>
  <input class="service" type="hidden" value="${esc(selectedService)}">
  <div class="grid grid3 employeeCompactTimes"><label>Anfang<select class="start timeSelect" aria-label="Anfang auswählen">${timeOptions(e.start||'')}</select></label><label>Ende<select class="end timeSelect" aria-label="Ende auswählen">${timeOptions(e.end||'')}</select></label><label>Pause<select class="pause" aria-label="Pause auswählen">${pauseOptions(e.pause??0)}</select></label></div>`;
  d.querySelector('.del').onclick=()=>d.remove();
  d.querySelector('.name').addEventListener('change',()=>{
    const selectedName=d.querySelector('.name').value;
    if(!selectedName){d.querySelector('.service').value='';d.querySelector('.selectedServiceLabel strong')?.remove();d.querySelector('.employeeCompactService').textContent='Tätigkeit auswählen';return;}
    openServicePicker('tagelohn',selected=>{d.querySelector('.service').value=selected;d.querySelector('.employeeCompactService').textContent=selected;},()=>{d.querySelector('.name').value=e.name||'';},selectedService);
  });
  ['start','end','pause'].forEach(c=>d.querySelector('.'+c).onchange=()=>calc(d));
  d.querySelector('.hours').addEventListener('change',ev=>{const v=parseHoursValue(ev.target.value);if(v>24){alert('Bitte höchstens 24 Stunden eingeben.');ev.target.value='';}});
  $('employees').append(d);
}
function addEmp(){
  if(!employees.length){alert('Bitte lege zuerst unter Verwaltung mindestens einen Mitarbeiter an.');return;}
  let modal=document.getElementById('tagelohnEmployeeWizard');
  if(!modal){
    modal=document.createElement('div');modal.id='tagelohnEmployeeWizard';modal.className='tagelohnEmployeeWizardOverlay';
    modal.innerHTML=`<div class="tagelohnEmployeeWizardDialog" role="dialog" aria-modal="true" aria-labelledby="tagelohnEmployeeWizardTitle">
      <button type="button" class="tagelohnEmployeeWizardClose" aria-label="Schließen">×</button>
      <div class="tagelohnEmployeeWizardStep" id="tagelohnEmployeeWizardStep">Schritt 1 von 3</div>
      <h2 id="tagelohnEmployeeWizardTitle">Mitarbeiter auswählen</h2>
      <div id="tagelohnEmployeeWizardBody"></div>
      <div class="tagelohnEmployeeWizardActions"><button type="button" class="secondary" id="tagelohnEmployeeWizardCancel">Abbrechen</button><button type="button" class="primary" id="tagelohnEmployeeWizardNext" style="display:none">Mitarbeiter hinzufügen</button></div>
    </div>`;document.body.append(modal);
  }
  let stage=1,name='',service='';
  const body=modal.querySelector('#tagelohnEmployeeWizardBody'),title=modal.querySelector('#tagelohnEmployeeWizardTitle'),step=modal.querySelector('#tagelohnEmployeeWizardStep'),next=modal.querySelector('#tagelohnEmployeeWizardNext');
  const close=()=>modal.classList.remove('open');
  const cancel=()=>close();
  const showActivity=()=>{
    stage=2;step.textContent='Schritt 2 von 3 · Tätigkeit';title.textContent='Tätigkeit auswählen';next.style.display='none';
    body.innerHTML=`<p class="hint"><strong>${esc(name)}</strong></p><div class="tagelohnActivityChoices"></div>`;
    const choices=body.querySelector('.tagelohnActivityChoices');
    if(!services.length){alert('Bitte lege zuerst unter Verwaltung eine Leistung an.');renderStage1();return;}
    services.forEach(v=>{const b=document.createElement('button');b.type='button';b.className='tagelohnActivityChoice';b.textContent=v;b.onclick=()=>{service=v;showTimeEntry();};choices.append(b);});
  };
  const calculateWizardHours=()=>{
    const start=body.querySelector('#wizardEmployeeStart').value,end=body.querySelector('#wizardEmployeeEnd').value,pause=Number(body.querySelector('#wizardEmployeePause').value||0);
    if(!start||!end)return;
    const [sh,sm]=start.split(':').map(Number),[eh,em]=end.split(':').map(Number),minutes=eh*60+em-sh*60-sm-pause;
    if(minutes>=0)body.querySelector('#wizardEmployeeHours').value=(minutes/60).toFixed(2).replace('.',',');
    else alert('Das Arbeitsende liegt vor dem Arbeitsbeginn.');
  };
  const showTimeEntry=()=>{
    stage=3;step.textContent='Schritt 3 von 3 · Arbeitszeit';title.textContent='Arbeitszeit eintragen';next.style.display='inline-flex';next.textContent='Mitarbeiter hinzufügen';
    body.innerHTML=`<p class="hint"><strong>${esc(name)}</strong> · ${esc(service)}</p>
      <label class="wizardHoursTop">Stunden<input id="wizardEmployeeHours" type="text" inputmode="none" autocomplete="off" placeholder="z. B. 7,5"></label>
      <div class="tagelohnTimeFields"><label>Arbeitsbeginn<select id="wizardEmployeeStart" class="timeSelect">${timeOptions('')}</select></label><label>Arbeitsende<select id="wizardEmployeeEnd" class="timeSelect">${timeOptions('')}</select></label><label>Pause<select id="wizardEmployeePause">${pauseOptions(0)}</select></label></div>
      <p class="wizardHoursHint">Die Stunden werden automatisch berechnet, sobald Beginn und Ende eingetragen sind. Du kannst sie oben auch direkt ändern.</p>`;
    ['wizardEmployeeStart','wizardEmployeeEnd','wizardEmployeePause'].forEach(id=>body.querySelector('#'+id).addEventListener('change',calculateWizardHours));
  };
  modal.querySelector('.tagelohnEmployeeWizardClose').onclick=cancel;modal.querySelector('#tagelohnEmployeeWizardCancel').onclick=cancel; // Kein Schließen durch Tippen außerhalb des Fensters.
  next.onclick=()=>{
    if(stage!==3)return;
    const start=body.querySelector('#wizardEmployeeStart').value,end=body.querySelector('#wizardEmployeeEnd').value,pause=Number(body.querySelector('#wizardEmployeePause').value||0);
    const raw=body.querySelector('#wizardEmployeeHours').value.trim().replace(',','.'),value=Number(raw);
    if(!raw||!Number.isFinite(value)||value<=0||value>24){alert('Bitte eine gültige Stundenzahl zwischen 0 und 24 eingeben oder Arbeitsbeginn und -ende auswählen.');return;}
    if((start&&!end)||(!start&&end)){alert('Bitte Arbeitsbeginn und Arbeitsende vollständig eingeben.');return;}
    if(start&&end){const [sh,sm]=start.split(':').map(Number),[eh,em]=end.split(':').map(Number);if(eh*60+em-sh*60-sm-pause<0){alert('Das Arbeitsende liegt vor dem Arbeitsbeginn.');return;}}
    renderEmployeeEntry({name,service,start,end,pause,hours:value.toFixed(2).replace('.',',')});close();
  };
  function renderStage1(){
    stage=1;step.textContent='Mitarbeiter';title.textContent='Mitarbeiter auswählen';next.style.display='none';
    body.innerHTML='<div class="tagelohnEmployeeChoices" aria-label="Mitarbeiterliste"></div>';
    const list=body.querySelector('.tagelohnEmployeeChoices');
    employees.forEach(employee=>{
      const button=document.createElement('button');button.type='button';button.className='tagelohnEmployeeChoice';button.textContent=employee;
      button.addEventListener('click',()=>{name=employee;showActivity();});list.append(button);
    });
    if(!employees.length)body.innerHTML='<p class="hint">Noch keine Mitarbeiter angelegt. Bitte zuerst Mitarbeiter in der Verwaltung hinzufügen.</p>';
  }
  renderStage1();modal.classList.add('open');
}
function parseHoursValue(value){
  const normalized=String(value??'').trim().replace(',','.');
  const number=Number(normalized);
  return Number.isFinite(number)?number:0;
}
function calc(d){const s=d.querySelector('.start')?.value,e=d.querySelector('.end')?.value,p=+(d.querySelector('.pause')?.value||0),hours=d.querySelector('.hours');if(s&&e&&hours){const a=s.split(':').map(Number),b=e.split(':').map(Number),m=b[0]*60+b[1]-a[0]*60-a[1]-p;if(m>=0)hours.value=(m/60).toFixed(2).replace('.',',');}}
function openTagelohnMaterialPopup(onMaterialSelected=null){
  let modal=$('tagelohnMaterialEntryPopup');
  if(!modal){
    modal=document.createElement('div');modal.id='tagelohnMaterialEntryPopup';modal.className='servicePickerOverlay';
    modal.innerHTML=`<div class="servicePickerDialog tagelohnMaterialDialog" role="dialog" aria-modal="true" aria-labelledby="tagelohnMaterialPopupTitle">
      <button type="button" class="servicePickerClose" aria-label="Schließen">×</button>
      <div class="materialPickerStep" id="tagelohnMaterialStep">Schritt 1 · Art</div>
      <h2 id="tagelohnMaterialPopupTitle">Eintrag hinzufügen</h2>
      <div id="tagelohnMaterialBody"></div>
      <div class="materialPickerActions"><button type="button" id="tagelohnMaterialBack" class="secondary" style="display:none">Zurück</button><button type="button" id="tagelohnMaterialCancel" class="secondary">Abbrechen</button></div>
    </div>`;document.body.append(modal);
  }
  const title=modal.querySelector('#tagelohnMaterialPopupTitle'),step=modal.querySelector('#tagelohnMaterialStep'),body=modal.querySelector('#tagelohnMaterialBody'),back=modal.querySelector('#tagelohnMaterialBack');
  let category=null,diameter='',selectedUnit='Stk',stage='type',pending=[],activeQty=null;
  const close=()=>{modal.classList.remove('open');document.getElementById('tagelohnGlobalNumpad')?.remove();activeQty=null;};
  const addSelectedEntry=(label)=>{
    // Der allgemeine Ordnername „Schächte“ ist in der fertigen Bezeichnung redundant.
    // Den konkreten Schachttyp (z. B. Hausanschlussschacht) behalten wir bei.
    const cleanLabel=String(label||'')
      .replace(/^\s*(?:(?:Schächte|Sackware|Schüttgüter|Schuettgueter)\s*(?:[·>:/-]\s*)?)+/i,'')
      .trim();
    if(typeof onMaterialSelected==='function')onMaterialSelected(cleanLabel);else item('materials',cleanLabel);
  };
  const makeChoice=(label,action,detail='')=>{const b=document.createElement('button');b.type='button';b.className='serviceChoiceButton';b.innerHTML=`<span>${esc(label)}</span>${detail?`<small>${esc(detail)}</small>`:''}`;b.onclick=action;body.append(b);};
  const filterChoices=()=>{};
  const showType=()=>{stage='type';category=null;diameter='';pending=[];step.textContent='Schritt 1 · Art auswählen';title.textContent='Was möchtest du hinzufügen?';body.classList.remove('tagelohnCategoryChoices');body.classList.add('tagelohnTypeChoices');back.style.display='none';body.innerHTML='';makeChoice('Material',showMaterialGroups,'Kanal, Schächte, Sackware und Schüttgüter');makeChoice('Sonstige Leistung',showOtherService,'Arbeitsleistung oder freie Position eingeben');};

  const flattenCatalogItems=(node,prefix='')=>[
    ...(node.items||[]).map(entry=>({name:prefix?`${prefix} / ${entry.name}`:String(entry.name||''),unit:entry.unit||'Stk'})),
    ...(node.folders||[]).flatMap(folder=>flattenCatalogItems(folder,prefix?`${prefix} / ${folder.name}`:folder.name))
  ].filter(entry=>entry.name);
  let catalogNavStack=[];
  const showCatalogNode=(node)=>{
    stage='category';category=node;step.textContent='Material · Ordner';title.textContent=node.name||'Material auswählen';
    body.classList.remove('tagelohnTypeChoices','tagelohnCategoryChoices');back.style.display='inline-flex';body.innerHTML='';
    const folders=node.folders||[];
    folders.forEach(folder=>makeChoice(folder.name,()=>{catalogNavStack.push(node);showCatalogNode(folder);}));
    if((node.items||[]).length){
      const entries=node.items.map(m=>({name:String(m.name||''),unit:m.unit||'Stk'})).filter(m=>m.name);
      if(!folders.length){category={name:node.name,items:entries};showMaterials();return;}
      makeChoice('Materialien in diesem Ordner',()=>{category={name:node.name,items:entries};showMaterials();});
    }
    if(!folders.length&&!(node.items||[]).length)body.innerHTML='<p class="hint">Dieser Ordner ist noch leer. Du kannst in den Stammdaten Unterordner oder Materialien hinzufügen.</p>';
  };
  const showMaterialGroups=()=>{
    stage='materialGroups';catalogNavStack=[];step.textContent='Schritt 2 · Material';title.textContent='Materialbereich auswählen';
    body.classList.remove('tagelohnTypeChoices','tagelohnCategoryChoices');back.style.display='inline-flex';body.innerHTML='';
    if(!materialCatalog.length){showEmptyMaterial('Material');return;}
    materialCatalog.forEach(entry=>makeChoice(entry.name,()=>showCatalogNode(entry)));
  };
  const showEmptyMaterial=(n)=>{stage='materials';title.textContent=n;step.textContent='Material · Auswahl';body.innerHTML='<p class="hint">In den Stammdaten sind für diesen Bereich noch keine Materialien hinterlegt.</p>';};
  const showChannelTypes=()=>showMaterialGroups();
  const showCategories=()=>showMaterialGroups();
  const showDiameter=()=>{stage='diameter';body.classList.remove('tagelohnCategoryChoices');step.textContent='Schritt 3 · Durchmesser';title.textContent=category.name+' · Durchmesser';back.style.display='inline-flex';body.innerHTML='<p class="hint">Bitte zuerst die passende Nennweite auswählen.</p><div class="tagelohnDnChoices"></div><label class="tagelohnMaterialField">Andere DN eingeben<input id="tagelohnCustomDn" type="text" inputmode="none" placeholder="Eigene Nennweite"></label>';const choices=body.querySelector('.tagelohnDnChoices');['DN 110','DN 125','DN 160','DN 200','DN 250','DN 315','DN 400','DN 500'].forEach(dn=>{const b=document.createElement('button');b.type='button';b.className='tagelohnMaterialUnit';b.textContent=dn;b.onclick=()=>{diameter=dn;showMaterials();};choices.append(b);});const custom=body.querySelector('#tagelohnCustomDn');custom.addEventListener('focus',()=>openKeypad(custom,true));};
  const openKeypad=(input,isDn=false)=>{
    activeQty=input;
    document.getElementById('tagelohnGlobalNumpad')?.remove();
    const panel=document.createElement('div');panel.id='tagelohnGlobalNumpad';panel.className='tagelohnNumpad tagelohnGlobalNumpad';
    panel.setAttribute('role','group');panel.setAttribute('aria-label',isDn?'Nennweite eingeben':'Materialmenge eingeben');
    const initialValue=input.value;
    panel.innerHTML=`<div class="tagelohnNumpadHead"><strong>${isDn?'Nennweite':'Menge eingeben'}</strong><button type="button" class="tagelohnNumpadClose" aria-label="Zahlenfeld schließen">×</button></div><div class="tagelohnNumpadDisplay" aria-live="polite">${input.value||'0'}</div><div class="tagelohnNumpadKeys">${['1','2','3','4','5','6','7','8','9',',','0','⌫'].map(k=>`<button type="button" data-key="${k}">${k}</button>`).join('')}</div><button type="button" class="tagelohnNumpadApply">Übernehmen</button>`;
    panel.classList.add('open');
    document.body.append(panel);
    panel.addEventListener('pointerdown',e=>e.preventDefault());
    const display=panel.querySelector('.tagelohnNumpadDisplay');
    const syncDisplay=()=>{display.textContent=input.value||'0';};
    panel.querySelectorAll('[data-key]').forEach(btn=>btn.onclick=()=>{const k=btn.dataset.key;if(k==='⌫')input.value=input.value.slice(0,-1);else if(k===','){if(!isDn&&!input.value.includes(','))input.value+=(input.value?'': '0')+',';}else if(/^\d$/.test(k))input.value+=k;syncDisplay();});
    panel.querySelector('.tagelohnNumpadClose').onclick=()=>{input.value=initialValue;panel.remove();activeQty=null;};
    panel.querySelector('.tagelohnNumpadApply').onclick=()=>{panel.remove();activeQty=null;if(isDn){const v=input.value.trim().replace(/^DN\s*/i,'');if(v){diameter='DN '+v;showMaterials();}}else input.dispatchEvent(new Event('input',{bubbles:true}));};
  };
  const showMaterials=()=>{stage='materials';body.classList.remove('tagelohnCategoryChoices');step.textContent='Schritt 4 · Artikel und Mengen';title.textContent=category.name+(diameter?' · '+diameter:'');body.classList.remove('tagelohnTypeChoices');back.style.display='inline-flex';body.innerHTML='';if(!(category.items||[]).length){body.innerHTML='<p class="hint">In dieser Kategorie sind noch keine Materialien hinterlegt.</p>';return;}
    const list=document.createElement('div');list.className='tagelohnMaterialArticleList';
    category.items.forEach(m=>{const row=document.createElement('div');row.className='tagelohnMaterialArticle';const name=document.createElement('div');name.className='tagelohnMaterialArticleName';name.textContent=m.name;const unit=document.createElement('small');unit.textContent=m.unit||'Stk';name.append(unit);const qty=document.createElement('input');qty.type='text';qty.readOnly=true;qty.inputMode='none';qty.placeholder='Menge';qty.value='';qty.setAttribute('aria-label',`Menge für ${m.name}`);qty.addEventListener('click',()=>openKeypad(qty));row.append(name,qty);list.append(row);});
    body.append(list);const footer=document.createElement('div');footer.className='tagelohnMaterialBatchFooter';footer.innerHTML='<span class="tagelohnMaterialBatchCount">Noch keine Mengen eingetragen</span><button type="button" class="primary" id="tagelohnMaterialBatchAdd">Hinzufügen</button>';body.append(footer);
    footer.querySelector('#tagelohnMaterialBatchAdd').onclick=()=>{const entries=[...list.querySelectorAll('.tagelohnMaterialArticle')].map((row,i)=>({name:category.items[i].name,unit:category.items[i].unit||'Stk',qty:row.querySelector('input').value.trim()})).filter(x=>x.qty);if(!entries.length){alert('Bitte gib zuerst mindestens eine Menge ein.');return;}for(const x of entries){const normalized=x.qty.replace(',','.');if(!Number.isFinite(Number(normalized))||Number(normalized)<=0){alert(`Bitte prüfe die Menge für ${x.name}.`);return;}}
      // Materialbezeichnung aus der tatsächlich durchlaufenen Ordnerstruktur bilden.
      // Beispiel: Materialverwaltung > Kanal > KG 2000 > DN 110 > Bogen 45 Grad
      // wird zu „KG 2000 Bogen 45° DN 110“ (ohne den allgemeinen Ordner „Kanal“).
      const selectedPath=[...catalogNavStack.map(node=>String(node.name||'').trim()),String(category.name||'').trim()].filter(Boolean);
      const pathParts=selectedPath.filter(part=>!/^materialverwaltung$/i.test(part)&&!/^kanal$/i.test(part));
      const kgIndex=pathParts.findIndex(part=>/^kg(?:\s*2000)?$/i.test(part));
      const dnPart=pathParts.find(part=>/^dn\s*\d+/i.test(part));
      const kgLabel=kgIndex>=0?pathParts[kgIndex].replace(/\s+/g,' ').toUpperCase().replace(/^KG 2000$/,'KG 2000') : '';
      const otherPath=kgIndex>=0?pathParts.filter((part,i)=>i>kgIndex&&part!==dnPart):pathParts;
      entries.forEach(x=>{
        const amount=String(Number(x.qty.replace(',','.'))).replace('.',',');
        const cleanName=String(x.name||'').replace(/\s+Grad\b/gi,'°').replace(/(\d)\s*°/g,'$1°').trim();
        const label=kgIndex>=0
          ? [kgLabel,cleanName,dnPart].filter(Boolean).join(' ')
          : [otherPath.join(' '),cleanName].filter(Boolean).join(' ');
        addSelectedEntry(`${label.replace(/\s+/g,' ').trim()} – ${amount} ${x.unit}`);
      });close();};
    list.addEventListener('input',()=>{const n=[...list.querySelectorAll('input')].filter(x=>x.value.trim()).length;footer.querySelector('span').textContent=n?`${n} Artikel mit Menge ausgewählt`:'Noch keine Mengen eingetragen';});
  };

  let shaftType='',shaftDn='',shaftConnection='',shaftGroup='',shaftStage='';
  const shaftCatalog={
    'Betonschacht':(materialCatalog.find(x=>String(x.name||'').toLowerCase()==='hausanschlussschacht')?.items||[]),
    'Beton-Sickerschacht':(materialCatalog.find(x=>String(x.name||'').toLowerCase()==='sickerschacht')?.items||[]),
    'Uponor-Schacht':{groups:{'Schachtboden':[
      'Schachtboden DN 400 · 1 Zulauf DN 150','Schachtboden DN 400 · 3 Zuläufe DN 100','Schachtboden DN 400 · 3 Zuläufe DN 150'
    ],'Steigrohr':['Steigrohr 50 cm','Steigrohr 80 cm','Steigrohr 100 cm','Steigrohr 125 cm','Steigrohr 150 cm','Steigrohr 200 cm'],
    'Abdeckung':['Kunststoff-Abdeckkappe A15','Teleskopabdeckung B125','Teleskopabdeckung D400','Schachtabdeckung DN 400','Kontrollschacht D400']}}
  };
  const showShaftTypes=()=>{shaftStage='types';stage='shaft';body.classList.remove('tagelohnShaftItemChoices');step.textContent='Schritt 3 · Schächte';title.textContent='Schachttyp auswählen';body.classList.remove('tagelohnCategoryChoices','tagelohnTypeChoices');back.style.display='inline-flex';body.innerHTML='';[['Hausanschlussschacht','Hausanschlussschacht'],['Sickerschacht','Sickerschacht'],['Uponorschacht','Uponorschacht']].forEach(([label,cat])=>makeChoice(label,()=>{shaftType=label;shaftDn='';shaftConnection='';shaftGroup='';const c=materialCatalog.find(x=>String(x.name||'').toLowerCase()===cat.toLowerCase());category=c||{name:cat,items:[]};if(label==='Uponorschacht')showShaftGroups();else showShaftDn();},'Materialien und Bauteile auswählen'));};
  const showShaftDn=()=>{shaftStage='dn';body.classList.remove('tagelohnShaftItemChoices');step.textContent='Schachtarbeiten · Durchmesser';title.textContent=shaftType+' · Durchmesser';back.style.display='inline-flex';body.innerHTML='<p class="hint">Bitte den Schachtdurchmesser auswählen.</p><div class="tagelohnDnChoices"></div>';const box=body.querySelector('.tagelohnDnChoices');['DN 800','DN 1000','DN 1200','DN 1500','DN 2000','DN 2500'].forEach(dn=>{const b=document.createElement('button');b.type='button';b.className='tagelohnMaterialUnit';b.textContent=dn;b.onclick=()=>{shaftDn=dn;showShaftItems(category.items||[]);};box.append(b);});};
  const showShaftGroups=()=>{shaftStage='groups';body.classList.remove('tagelohnShaftItemChoices');step.textContent='Uponor-Schacht · Bauteilgruppe';title.textContent='Uponor DN 400 · Bauteil auswählen';back.style.display='inline-flex';body.innerHTML='';Object.entries(shaftCatalog['Uponor-Schacht'].groups).forEach(([g,items])=>makeChoice(g,()=>{shaftGroup=g;showShaftItems(items);},items.length+' Auswahlmöglichkeiten'));};
  const showShaftItems=(items)=>{
    shaftStage='items';step.textContent='Schachtarbeiten · Artikel und Mengen';
    title.textContent=shaftType+(shaftType==='Uponorschacht'?' · DN 400':shaftDn?' · '+shaftDn:'')+(shaftGroup?' · '+shaftGroup:'');
    back.style.display='inline-flex';body.classList.remove('tagelohnShaftItemChoices');body.innerHTML='';
    const normalized=(items||[]).map(entry=>typeof entry==='string'?{name:entry,unit:'Stk'}:entry&&typeof entry==='object'?{name:String(entry.name||entry.label||''),unit:String(entry.unit||'Stk')}:null).filter(x=>x&&x.name);
    if(!normalized.length){body.innerHTML='<p class="hint">Für diesen Schachttyp sind keine Bauteile hinterlegt. Bitte ergänze sie in den Stammdaten unter Material.</p>';return;}
    const list=document.createElement('div');list.className='tagelohnMaterialArticleList';
    normalized.forEach(entry=>{
      const row=document.createElement('div');row.className='tagelohnMaterialArticle';
      const name=document.createElement('div');name.className='tagelohnMaterialArticleName';name.textContent=entry.name;
      const unit=document.createElement('small');unit.textContent=entry.unit||'Stk';name.append(unit);
      const qty=document.createElement('input');qty.type='text';qty.readOnly=true;qty.inputMode='none';qty.placeholder='Menge';qty.value='';
      qty.setAttribute('aria-label',`Menge für ${entry.name}`);qty.addEventListener('click',()=>openKeypad(qty));
      row.append(name,qty);list.append(row);
    });
    body.append(list);
    const footer=document.createElement('div');footer.className='tagelohnMaterialBatchFooter';
    footer.innerHTML='<span class="tagelohnMaterialBatchCount">Noch keine Mengen eingetragen</span><button type="button" class="primary" id="tagelohnShaftBatchAdd">Hinzufügen</button>';
    body.append(footer);
    footer.querySelector('#tagelohnShaftBatchAdd').onclick=()=>{
      const entries=[...list.querySelectorAll('.tagelohnMaterialArticle')].map((row,i)=>({name:normalized[i].name,unit:normalized[i].unit||'Stk',qty:row.querySelector('input').value.trim()})).filter(x=>x.qty);
      if(!entries.length){alert('Bitte gib zuerst mindestens eine Menge ein.');return;}
      for(const x of entries){const val=Number(x.qty.replace(',','.'));if(!Number.isFinite(val)||val<=0){alert(`Bitte prüfe die Menge für ${x.name}.`);return;}}
      entries.forEach(x=>{
        const shaftLabel=shaftType==='Uponorschacht'?'Uponorschacht · DN 400 · Anschluss DN 150':`${shaftType}${shaftDn?' · '+shaftDn:''}`;
        const amount=String(Number(x.qty.replace(',','.'))).replace('.',',');
        addSelectedEntry(`${shaftLabel} · ${x.name} – ${amount} ${x.unit}`);
      });
      close();
    };
    list.addEventListener('input',()=>{
      const count=[...list.querySelectorAll('input')].filter(input=>input.value.trim()).length;
      footer.querySelector('span').textContent=count?`${count} Artikel mit Menge ausgewählt`:'Noch keine Mengen eingetragen';
    });
  };
  const showShaftQuantity=(name,unit='Stk')=>{shaftStage='quantity';step.textContent='Schachtarbeiten · Menge';title.textContent='Menge eingeben';back.style.display='inline-flex';body.classList.remove('tagelohnShaftItemChoices');body.innerHTML=`<div class="materialSelectionSummary"><div><small>Schachttyp</small><b>${esc(shaftType)}</b></div>${shaftDn?`<div><small>Durchmesser</small><b>${esc(shaftDn)}</b></div>`:''}${shaftGroup?`<div><small>Bauteilgruppe</small><b>${esc(shaftGroup)}</b></div>`:''}${shaftConnection?`<div><small>Zulauf</small><b>${esc(shaftConnection)}</b></div>`:''}<div><small>Material</small><b>${esc(name)}</b></div></div><label class="materialQuantityLabel">Menge (${esc(unit)})<input id="tagelohnShaftQty" type="text" inputmode="none" autocomplete="off" placeholder="Menge eingeben" readonly></label><p class="materialUnitHint">Einheit: <strong>${esc(unit)}</strong></p><button type="button" class="primary materialPickerAdd" id="tagelohnShaftAdd">Material übernehmen</button>`;selectedUnit=unit;const qty=body.querySelector('#tagelohnShaftQty');qty.addEventListener('click',()=>openKeypad(qty));body.querySelector('#tagelohnShaftAdd').onclick=()=>{const raw=qty.value.trim().replace(',','.');if(!raw||!Number.isFinite(Number(raw))||Number(raw)<=0){alert('Bitte eine gültige Menge eingeben.');return;}const shaftLabel=shaftType==='Uponorschacht'?'Uponorschacht · DN 400 · Anschluss DN 150':`${shaftType}${shaftDn?' · '+shaftDn:''}`;const label=[shaftLabel,name].filter(Boolean).join(' · ')+` – ${String(Number(raw)).replace('.',',')} ${selectedUnit}`;saveEntry(label);};};
  const saveEntry=(label)=>{addSelectedEntry(label);close();};
  const showOtherService=()=>{stage='other';body.classList.remove('tagelohnCategoryChoices');step.textContent='Schritt 2 · Sonstige Leistung';title.textContent='Sonstige Leistung eingeben';body.classList.remove('tagelohnTypeChoices');back.style.display='inline-flex';selectedUnit='Stk';body.innerHTML=`<label class="tagelohnMaterialField">Bezeichnung<input id="tagelohnOtherName" type="text" autocomplete="off" placeholder="z. B. An- und Abfahrt"></label><label class="materialQuantityLabel">Menge<input id="tagelohnOtherQty" type="text" inputmode="none" autocomplete="off" placeholder="Menge eingeben" readonly></label><div class="tagelohnMaterialUnitLabel">Einheit auswählen</div><div class="tagelohnMaterialUnits" id="tagelohnOtherUnits"></div><button type="button" class="primary materialPickerAdd" id="tagelohnOtherAdd">Leistung übernehmen</button>`;const qty=body.querySelector('#tagelohnOtherQty');qty.onclick=()=>openKeypad(qty);const units=body.querySelector('#tagelohnOtherUnits');['Stk','m','lfm','qm','cbm','Sack'].forEach(unit=>{const b=document.createElement('button');b.type='button';b.className='tagelohnMaterialUnit'+(unit===selectedUnit?' selected':'');b.textContent=unit;b.onclick=()=>{selectedUnit=unit;units.querySelectorAll('button').forEach(x=>x.classList.toggle('selected',x===b));};units.append(b);});body.querySelector('#tagelohnOtherAdd').onclick=()=>{const name=body.querySelector('#tagelohnOtherName').value.trim(),raw=qty.value.trim().replace(',','.');if(!name){alert('Bitte eine Bezeichnung eingeben.');return;}if(!raw||!Number.isFinite(Number(raw))||Number(raw)<=0){alert('Bitte eine gültige Menge eingeben.');return;}saveEntry(`${name} – ${String(Number(raw)).replace('.',',')} ${selectedUnit}`);};};
  back.onclick=()=>{if(stage==='shaft'){if(shaftStage==='quantity')showShaftItems(shaftType==='Uponorschacht'?shaftCatalog['Uponor-Schacht'].groups[shaftGroup]:shaftCatalog[shaftType]);else if(shaftStage==='items'){if(shaftType==='Uponorschacht')showShaftGroups();else showShaftDn();}else if(shaftStage==='groups'||shaftStage==='dn')showShaftTypes();else showMaterialGroups();}else if(stage==='channel')showMaterialGroups();else if(stage==='materialGroups')showType();else if(stage==='category'){if(catalogNavStack.length)showCatalogNode(catalogNavStack.pop());else showMaterialGroups();}else if(stage==='diameter')showChannelTypes();else if(stage==='materials'){if(catalogNavStack.length)showCatalogNode(catalogNavStack.pop());else showMaterialGroups();}else if(stage==='other')showType();};
  // Das X oben rechts verhält sich wie „Zurück“: eine Ebene zurück, ohne Rückfrage.
  // Nur auf der ersten Auswahl-Ebene wird der gesamte Materialdialog geschlossen.
  modal.querySelector('.servicePickerClose').onclick=()=>{
    if(back.style.display!=='none') back.click();
    else close();
  };
  modal.classList.add('open');showType();
}

function openItemEditor(input, kind){
  const original=String(input.value||'');
  const overlay=document.createElement('div');overlay.className='itemEditOverlay';
  const modal=document.createElement('div');modal.className='itemEditModal';
  const title=kind==='materials'?'Material bearbeiten':'Arbeit bearbeiten';
  let name=original,qty='',unit='',dn='';
  if(kind==='materials'){
    const amountMatch=original.match(/\s+[–-]\s*([\d.,]+)\s*([^\s]+)\s*$/);
    if(amountMatch){qty=amountMatch[1];unit=amountMatch[2];name=original.slice(0,amountMatch.index).trim();}
    const dnMatch=name.match(/\s*[·•]\s*DN\s*([\d.,]+)/i);
    if(dnMatch){dn=dnMatch[1];name=name.slice(0,dnMatch.index).trim();}
  }
  const safe=(v)=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  modal.innerHTML=`<div class="itemEditHead"><h3>${title}</h3><button type="button" class="itemEditClose" aria-label="Schließen">×</button></div>
    <label>Bezeichnung<input class="itemEditName" type="text" value="${safe(name)}" autocomplete="off"></label>
    ${kind==='materials'?`<div class="itemEditGrid">${dn!==''?`<label>Größe / DN<input class="itemEditDn" type="text" inputmode="decimal" value="${safe(dn)}" placeholder="z. B. 110"></label>`:''}<label>Menge<input class="itemEditQty" type="text" inputmode="decimal" value="${safe(qty)}" placeholder="Menge"></label><label>Einheit<input class="itemEditUnit" type="text" value="${safe(unit)}" placeholder="z. B. Stk, m, cbm"></label></div>`:''}
    <div class="itemEditActions"><button type="button" class="secondary itemEditCancel">Abbrechen</button><button type="button" class="primary itemEditSave">Speichern</button></div>`;
  overlay.append(modal);document.body.append(overlay);
  const close=()=>overlay.remove();
  modal.querySelector('.itemEditClose').onclick=close;modal.querySelector('.itemEditCancel').onclick=close;
  modal.querySelector('.itemEditSave').onclick=()=>{
    const newName=modal.querySelector('.itemEditName').value.trim();
    if(!newName){alert('Bitte eine Bezeichnung eingeben.');return;}
    if(kind==='materials'){
      const q=modal.querySelector('.itemEditQty').value.trim().replace(',','.');
      const u=modal.querySelector('.itemEditUnit').value.trim();
      if(!q||!Number.isFinite(Number(q))||Number(q)<=0){alert('Bitte eine gültige Menge eingeben.');return;}
      if(!u){alert('Bitte eine Einheit eingeben.');return;}
      const dnInput=modal.querySelector('.itemEditDn');
      const size=dnInput?dnInput.value.trim().replace(/^DN\s*/i,''):'';
      input.value=`${newName}${dnInput&&size?' · DN '+size:''} – ${String(Number(q)).replace('.',',')} ${u}`;
    }else input.value=newName;
    input.dispatchEvent(new Event('change',{bubbles:true}));close();
  };
  modal.querySelector('.itemEditName')?.focus();
}

function item(id,v=''){
  const d=document.createElement('div');d.className='item';
  const input=document.createElement('input');input.type='text';input.value=String(v??'');input.readOnly=!!v;
  input.autocomplete='off';input.setAttribute('autocapitalize','sentences');input.setAttribute('spellcheck','false');
  input.setAttribute('data-form-type','other');input.placeholder='Eintrag eingeben…';input.setAttribute('aria-label','Eintrag');
  input.setAttribute('aria-readonly','true');input.tabIndex=-1;
  const edit=document.createElement('button');edit.type='button';edit.className='editItem';edit.textContent='✎';edit.setAttribute('aria-label','Eintrag bearbeiten');edit.title='Bearbeiten';
  const del=document.createElement('button');del.type='button';del.className='del';del.textContent='×';del.setAttribute('aria-label','Eintrag löschen');
  edit.onclick=()=>openItemEditor(input,id);edit.style.display=v?'inline-flex':'none';
  input.addEventListener('blur',()=>{if(input.value.trim()){input.readOnly=true;edit.style.display='inline-flex';}});
  input.addEventListener('keydown',e=>{if(e.key==='Enter')input.blur();});
  // Long-Press-Sortierung: Zeile bleibt nicht editierbar, dadurch keine Tastatur/Textauswahl.
  let pressTimer=null,dragging=false,touchId=null,touchStartY=0,mouseStartY=0,mouseDown=false;
  const clearPress=()=>{if(pressTimer){clearTimeout(pressTimer);pressTimer=null;}};
  const moveRow=(clientY)=>{const parent=d.parentElement;if(!parent)return;const siblings=[...parent.querySelectorAll(':scope > .item')].filter(x=>x!==d);let target=null;for(const sibling of siblings){const r=sibling.getBoundingClientRect();if(clientY<r.top+r.height/2){target=sibling;break;}}if(target)parent.insertBefore(d,target);else parent.appendChild(d);};
  const beginDrag=()=>{dragging=true;d.classList.add('itemDragging');document.body.classList.add('itemSortActive');if(navigator.vibrate)navigator.vibrate(22);};
  const finishDrag=()=>{clearPress();if(dragging){d.classList.remove('itemDragging');document.body.classList.remove('itemSortActive');}dragging=false;touchId=null;mouseDown=false;};
  d.addEventListener('contextmenu',e=>e.preventDefault());
  d.addEventListener('selectstart',e=>{if(input.readOnly)e.preventDefault();});
  d.addEventListener('touchstart',e=>{if(e.touches.length!==1||e.target.closest('button'))return;const t=e.touches[0];touchId=t.identifier;touchStartY=t.clientY;clearPress();pressTimer=setTimeout(beginDrag,420);},{passive:true});
  d.addEventListener('touchmove',e=>{if(touchId===null)return;const t=[...e.touches].find(x=>x.identifier===touchId);if(!t)return;if(!dragging&&Math.abs(t.clientY-touchStartY)>12){clearPress();touchId=null;return;}if(dragging){e.preventDefault();moveRow(t.clientY);}},{passive:false});
  d.addEventListener('touchend',finishDrag,{passive:true});d.addEventListener('touchcancel',finishDrag,{passive:true});
  d.addEventListener('mousedown',e=>{if(e.button!==0||e.target.closest('button'))return;mouseDown=true;mouseStartY=e.clientY;clearPress();pressTimer=setTimeout(beginDrag,420);});
  document.addEventListener('mousemove',e=>{if(!mouseDown)return;if(!dragging&&Math.abs(e.clientY-mouseStartY)>12){clearPress();return;}if(dragging)moveRow(e.clientY);});
  document.addEventListener('mouseup',()=>{if(mouseDown)finishDrag();});
  del.onclick=()=>d.remove();d.append(input,edit,del);$(id).append(d);if(!v)input.value='';
}

var c=$('sig'),ctx=c.getContext('2d'),down=false;

function hasSignature(){
  // Nur tatsächlich sichtbare Striche zählen. Ein leerer, weißer/undurchsichtiger
  // Canvas-Hintergrund darf nicht als Unterschrift gelten.
  const data=ctx.getImageData(0,0,c.width,c.height).data;
  for(let i=0;i<data.length;i+=4){
    const alpha=data[i+3];
    if(alpha>10){
      const luminance=0.2126*data[i]+0.7152*data[i+1]+0.0722*data[i+2];
      if(luminance<242) return true;
    }
  }
  return false;
}
function updateSignatureStatus(){
  const s=$('signatureStatus');
  if(!s)return;
  const signed=hasSignature();
  s.textContent=signed?'✓ Unterschrift vorhanden':'Noch nicht unterschrieben';
  s.classList.toggle('signed',signed);
}
function summaryMoneyHours(){
  return [...document.querySelectorAll('.employee')].reduce((sum,d)=>sum+(parseHoursValue(d.querySelector('.hours')?.value)),0);
}
function renderSummary(){
  const data=collect();
  const rows=data.employees.filter(e=>e.name||e.service||e.hours||e.start||e.end||e.pause).map(e=>`
    <tr><td>${esc(e.name||'—')}</td><td>${esc(e.service||'—')}</td><td>${(parseHoursValue(e.hours)).toFixed(2).replace('.',',')} Std.</td><td>${esc(e.start||'—')}</td><td>${esc(e.end||'—')}</td><td>${e.pause?esc(String(e.pause))+' min':'—'}</td></tr>`).join('');
  const savedForSummary = Number.isInteger(editingReportIndex) ? reports[editingReportIndex] : null;
  const summaryIsSigned = hasSignature();
  const editPencil = step =>
    `<button type="button" class="summaryEditPencil" data-summary-edit="${step}" aria-label="Diesen Abschnitt bearbeiten" title="Diesen Abschnitt bearbeiten"><span aria-hidden="true">✎</span></button>`;
  $('summaryContent').innerHTML=`
    <div class="summaryBlock"><div class="summaryBlockHead"><h3>Tagelohnnachweis</h3>${editPencil(1)}</div><div class="summaryMeta">
      <div><b>Datum</b>${esc(formatDate(data.date)||'—')}</div>
      <div><b>Auftraggeber</b>${esc(data.contractor||'—')}</div>
      <div><b>Bauvorhaben</b>${esc(data.project||'—')}</div>
      <div><b>Anschrift</b>${esc(data.address||'—').replaceAll('\n','<br>')}</div>
    </div><label class="summaryEmailField">E-Mail-Adresse des Kunden (hier vor Ort eintragen, optional)<input id="summaryCustomerEmail" type="email" autocomplete="email" value="${esc(data.email||customers.find(c=>c.name===data.contractor)?.email||'')}" placeholder="name@beispiel.de"><small>Die Adresse wird in den Kunden-Stammdaten gespeichert und unter der Anschrift in die PDF übernommen.</small></label></div>
    <div class="summaryBlock"><div class="summaryBlockHead"><h3>Mitarbeiter und Leistungen</h3>${editPencil(2)}</div>
      ${rows?`<div style="overflow:auto"><table class="summaryTable"><thead><tr><th>Mitarbeiter</th><th>Leistung</th><th>Stunden</th><th>Anfang</th><th>Ende</th><th>Pause</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<div class="empty">Keine Mitarbeiter eingetragen.</div>'}
    </div>
    <div class="summaryBlock"><div class="summaryBlockHead"><h3>Ausgeführte Arbeiten</h3>${editPencil(3)}</div>${data.works.length?`<ul class="summaryList">${data.works.map(v=>`<li>${esc(v)}</li>`).join('')}</ul>`:'<div class="empty">Keine Angaben.</div>'}</div>
    <div class="summaryBlock"><div class="summaryBlockHead"><h3>Material / sonstige Leistungen</h3>${editPencil(3)}</div>${data.materials.length?`<ul class="summaryList">${data.materials.map(v=>`<li>${esc(v)}</li>`).join('')}</ul>`:'<div class="empty">Keine Angaben.</div>'}</div>
    <div class="summaryBlock"><div class="summaryBlockHead"><h3>Unterschrift Auftraggeber</h3></div><div class="hint">Mit der Unterschrift bestätigt der Auftraggeber die oben angezeigten Angaben.</div></div>`;

  // Buttons are bound after the summary HTML is rebuilt. The step is explicitly
  // selected before opening the editor, so the pencil cannot land on a stale step.
  $('summaryContent').querySelectorAll('button[data-summary-edit]').forEach(button => {
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      // Auch unterschriebene Nachweise dürfen nachträglich ergänzt werden.
      // Die bestehende Unterschrift bleibt im Signaturfeld erhalten.
      const targetStep = Math.max(1, Math.min(3, Number(button.getAttribute('data-summary-edit')) || 1));
      tagelohnWizardStep = targetStep;
      renderTagelohnWizard();
      show('editor');
      window.scrollTo(0, 0);
      requestAnimationFrame(() => {
        const panel = $('tagelohnStep' + targetStep);
        if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    };
  });
}

function clearSignature(){ctx.clearRect(0,0,c.width,c.height); updateSignatureStatus()}
function fill(r){
  // Neuer Tagelohn muss IMMER mit einem komplett leeren Formular starten.
  // Die gespeicherten Kunden/Projekte bleiben erhalten, werden aber nicht als
  // zuletzt verwendete Auswahl in einen neuen Nachweis übernommen.
  const isNew=!r || Object.keys(r).length===0;
  if(isNew)tagelohnReadOnly=false;
  $('date').value=isNew?today():(r.date||today());
  syncDateDisplay();

  if(isNew){
    renderCustomerSelect('');
    const contractor=$('contractorSelect');
    contractor.value='';
    contractor.dataset.manualName='';
    $('address').value='';
    $('project').value='';
    $('client').value='';
    $('employees').innerHTML='';
    $('works').innerHTML='';
    $('materials').innerHTML='';
    // Kein alter Bauvorhaben-Text und keine alte Auswahl übernehmen.
    const projectSelect=$('projectSelect');
    if(projectSelect){
      projectSelect.innerHTML='<option value=""></option>';
      projectSelect.value='';
    }
    $('project').style.display='block';
    clearSignature();
    updateSignatureStatus();
    return;
  }

  renderCustomerSelect(r.contractor||'');
  $('contractorSelect').dataset.manualName=r.contractor||'';
  $('address').value=r.address||'';
  $('project').value=r.project||'';
  renderProjectSelect(r.project||'');
  $('client').value=r.client||'';
  $('employees').innerHTML='';(r.employees||[]).forEach(entry=>renderEmployeeEntry(entry));
  $('works').innerHTML='';(r.works||[]).forEach(v=>item('works',v));
  $('materials').innerHTML='';(r.materials||[]).forEach(v=>item('materials',v));
  clearSignature();
  if(r.signature){
    let img=new Image();
    img.onload=()=>{
      ctx.drawImage(img,0,0,c.width,c.height);
      // Eine vorhandene Unterschrift sperrt den Nachweis nicht mehr.
      // Sie bleibt beim Bearbeiten erhalten.
      tagelohnReadOnly=false;
      updateSignatureStatus();
      updateTagelohnSummarySignatureStatus();
    };
    img.src=r.signature;
  } else {
    tagelohnReadOnly=false;
    updateSignatureStatus();
    updateTagelohnSummarySignatureStatus();
  }
}
function collect(){const selectedCustomer=customers.find(c=>c.name===contractorName());return{date:$('date').value,contractor:contractorName(),address:$('address').value,email:$('summaryCustomerEmail')?.value.trim()??selectedCustomer?.email??'',project:$('project').value,client:$('client').value,employees:[...document.querySelectorAll('.employee')].map(d=>{const service=d.querySelector('.service').value;return {hours:parseHoursValue(d.querySelector('.hours').value),service,activity:service,name:d.querySelector('.name').value,start:d.querySelector('.start').value,end:d.querySelector('.end').value,pause:+d.querySelector('.pause').value||0}}),works:[...document.querySelectorAll('#works input')].map(x=>x.value).filter(Boolean),materials:[...document.querySelectorAll('#materials input')].map(x=>x.value).filter(Boolean),signature:$('sig').toDataURL()}}
// Dauerhafte lokale Speicherung der Tagelöhne in IndexedDB.
// localStorage bleibt als Rückfallebene und für die Migration erhalten.
const TAGELohn_DB_NAME='BaustellenAppLocalDB';
const TAGELohn_DB_STORE='documents';
const TAGELohn_DB_KEY='tagelohn-reports-v1';
let tagelohnDbPromise=null;
function openTagelohnDb(){
  if(!('indexedDB' in window))return Promise.reject(new Error('IndexedDB ist nicht verfügbar.'));
  if(!tagelohnDbPromise)tagelohnDbPromise=new Promise((resolve,reject)=>{
    const request=indexedDB.open(TAGELohn_DB_NAME,1);
    request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(TAGELohn_DB_STORE))db.createObjectStore(TAGELohn_DB_STORE);};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('Lokaler Speicher konnte nicht geöffnet werden.'));
    request.onblocked=()=>reject(new Error('Der lokale Speicher ist durch einen anderen App-Tab blockiert.'));
  });
  return tagelohnDbPromise;
}
async function writeTagelohnDb(snapshot){
  const db=await openTagelohnDb();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(TAGELohn_DB_STORE,'readwrite');
    tx.objectStore(TAGELohn_DB_STORE).put(snapshot,TAGELohn_DB_KEY);
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('Speichern in IndexedDB fehlgeschlagen.'));tx.onabort=()=>reject(tx.error||new Error('Speichervorgang wurde abgebrochen.'));
  });
}
async function restoreTagelohnDb(){
  try{
    const db=await openTagelohnDb();
    const stored=await new Promise((resolve,reject)=>{
      const tx=db.transaction(TAGELohn_DB_STORE,'readonly'),request=tx.objectStore(TAGELohn_DB_STORE).get(TAGELohn_DB_KEY);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    if(Array.isArray(stored)){
      reports=stored;
      try{localStorage.setItem('tagelohn',JSON.stringify(reports));}catch(_){ }
    }else{
      // Einmalige Übernahme vorhandener Nachweise aus dem bisherigen Speicher.
      await writeTagelohnDb(reports.slice());
    }
    if(Array.isArray(reports)){
      renderTagelohnHome();render();
      const countElement=$('count');if(countElement)countElement.textContent=reports.length+' Nachweis'+(reports.length===1?'':'e');
    }
    try{await navigator.storage?.persist?.();}catch(_){ }
  }catch(error){
    console.warn('IndexedDB-Speicherung nicht verfügbar; localStorage bleibt aktiv:',error);
  }
}
function save(){
  const snapshot=reports.map(item=>({...item}));
  try{localStorage.setItem('tagelohn',JSON.stringify(snapshot));}catch(error){console.error('Zusätzliche Browser-Sicherung fehlgeschlagen:',error);}
  // Jeder bestehende Speichervorgang schreibt zusätzlich in die dauerhafte Datenbank.
  const durableWrite=writeTagelohnDb(snapshot).then(()=>true).catch(error=>{console.error('Dauerhaftes Speichern der Tagelöhne fehlgeschlagen:',error);return false;});
  const countElement=$('count');
  if(countElement)countElement.textContent=reports.length+' Nachweis'+(reports.length===1?'':'e');
  return durableWrite;
}

// Dokumentübergabe ohne Cloud: vollständiger Tagelohn-Datensatz als portable Datei.
// _transferId bleibt über Hin- und Rückversand gleich, damit die Rückgabe den
// ursprünglichen Datensatz aktualisiert statt einen zweiten anzulegen.
function ensureTransferId(item){
  if(!item._transferId){
    item._transferId='tl_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,12);
  }
  return item._transferId;
}

// Erstellt für jeden einzelnen Tagelohn eine importierbare Sicherungsdatei.
// Auf dem iPad öffnet sich die Teilen-Ansicht; dort kann „In Dateien sichern“
// gewählt werden. Das JSON enthält den vollständigen Datensatz, nicht nur das PDF.
function customerSnapshotForReports(documents){
  const names=[...new Set((documents||[]).map(r=>String(r?.contractor||'').trim()).filter(Boolean))];
  return customers.filter(c=>names.some(name=>name.toLowerCase()===String(c.name||'').trim().toLowerCase()))
    .map(c=>({id:c.id,name:c.name,address:c.address||'',email:c.email||'',projects:Array.isArray(c.projects)?[...c.projects]:[]}));
}
async function exportSingleTagelohnDocument(report){
  const documents=[{...report}];
  const payload={format:'baustellen-app-tagelohn-transfer',version:1,exportedAt:new Date().toISOString(),backup:true,customers:customerSnapshotForReports(documents),documents};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  // Gleicher Dateistamm wie beim PDF, nur mit .json statt .pdf.
  const filename=pdfFilename(report).replace(/\.pdf$/i,'.json');
  const file=new File([blob],filename,{type:'application/json'});
  let shareCompleted=false;
  if(navigator.share && (!navigator.canShare || navigator.canShare({files:[file]}))){
    try{
      await navigator.share({files:[file],title:'Tagelohn-Sicherung'});
      shareCompleted=true;
    }catch(error){
      if(error?.name==='AbortError')return;
      downloadTransferFile(blob,filename);
      alert('Der Tagelohn ist in der App gespeichert. Die Sicherungsdatei wurde heruntergeladen. Bitte speichere sie anschließend in OneDrive.');
      return;
    }
  }else{
    downloadTransferFile(blob,filename);
    alert('Der Tagelohn ist in der App gespeichert. Die Sicherungsdatei wurde heruntergeladen. Bitte speichere sie anschließend in OneDrive.');
    return;
  }
  if(shareCompleted && confirm('Hast du die Sicherungsdatei in OneDrive gespeichert?')){
    const transferId=report?._transferId;
    const index=reports.findIndex(item=>transferId && item?._transferId===transferId);
    if(index>=0){
      reports[index]={...reports[index],onedriveSaved:true,onedriveSavedAt:new Date().toISOString()};
      await save();
      render();
    }
  }
}


function exportSelectedTagelohns(indexes){
  indexes=[...new Set((indexes||[]).map(Number).filter(i=>Number.isInteger(i)&&reports[i]))];
  if(!indexes.length){alert('Bitte mindestens einen Tagelohnnachweis auswählen.');return;}
  const documents=indexes.map(i=>{
    const original=reports[i],item={...original};
    item._transferId=ensureTransferId(original);reports[i]._transferId=item._transferId;return item;
  });
  save();
  const payload={format:'baustellen-app-tagelohn-transfer',version:1,exportedAt:new Date().toISOString(),customers:customerSnapshotForReports(documents),documents};
  const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});
  const filename=`Tagelohn-Uebergabe-${new Date().toISOString().slice(0,10)}.json`;
  const file=new File([blob],filename,{type:'application/json'});
  if(navigator.canShare?.({files:[file]}) && navigator.share){
    navigator.share({files:[file]})
      .catch(err=>{if(err?.name!=='AbortError')downloadTransferFile(blob,filename);});
  }else{
    downloadTransferFile(blob,filename);
    alert('Die Übergabedatei wurde gespeichert. Bitte anschließend in Mail oder WhatsApp als Anhang auswählen.');
  }
}

// Eigener App-Dialog nach dem Teilen einer PDF: Versand und OneDrive-Sicherung
// werden getrennt bestätigt und mit eigenem Zeitstempel gespeichert.
function askPdfShareOutcome(count=1){
  return new Promise(resolve=>{
    let overlay=document.getElementById('pdfShareOutcomeDialog');
    if(overlay)overlay.remove();
    overlay=document.createElement('div');overlay.id='pdfShareOutcomeDialog';overlay.className='servicePickerOverlay open';
    overlay.innerHTML=`<section class="servicePickerDialog" role="dialog" aria-modal="true" aria-labelledby="pdfShareOutcomeTitle">
      <h2 id="pdfShareOutcomeTitle">Was hast du mit ${count===1?'der PDF':`den ${count} PDFs`} gemacht?</h2>
      <p>Bitte wähle aus, was du im Teilen-Menü tatsächlich erledigt hast.</p>
      <div class="servicePickerButtons" style="grid-template-columns:1fr">
        <button type="button" class="serviceChoiceButton" data-result="sent">✉️ Per E-Mail versendet</button>
        <button type="button" class="serviceChoiceButton" data-result="saved">☁️ In OneDrive gesichert</button>
      </div>
      <div class="servicePickerActions"><button type="button" class="secondary" data-result="cancel">Abbrechen</button></div>
    </section>`;
    const finish=value=>{overlay.remove();resolve(value);};
    overlay.querySelectorAll('[data-result]').forEach(button=>button.addEventListener('click',()=>finish(button.dataset.result)));
    document.body.append(overlay);
  });
}
function markReportsShareOutcome(indexes,outcome){
  const timestamp=new Date().toISOString();
  indexes.forEach(i=>{if(!reports[i])return;
    const base={...reports[i],pdfCreated:true,pdfCreatedAt:reports[i].pdfCreatedAt||timestamp};
    // Versand und OneDrive-Sicherung sind unabhängige Nachweise:
    // eine neue Bestätigung darf den jeweils anderen Status nicht löschen.
    if(outcome==='sent')reports[i]={...base,sent:true,sentAt:timestamp};
    if(outcome==='saved')reports[i]={...base,onedriveSaved:true,onedriveSavedAt:timestamp};
  });
}

function openSendWizard(){
  let overlay=document.getElementById('tagelohnSendWizard');
  if(!overlay){
    overlay=document.createElement('div');overlay.id='tagelohnSendWizard';overlay.className='transferModalOverlay';
    overlay.innerHTML='<section class="transferModal" role="dialog" aria-modal="true" aria-labelledby="transferModalTitle"><button type="button" class="transferModalClose" aria-label="Schließen">×</button><div class="transferModalStep" id="transferModalStep"></div><h2 id="transferModalTitle"></h2><div id="transferModalBody"></div><div class="transferModalActions"><button type="button" class="secondary" id="transferModalBack">Zurück</button><button type="button" class="primary" id="transferModalNext">Weiter</button></div></section>';
    document.body.append(overlay);
    overlay.querySelector('.transferModalClose').onclick=()=>overlay.remove();
  }
  const state={customer:null,project:null,step:1,selected:[]};
  const title=overlay.querySelector('#transferModalTitle'),step=overlay.querySelector('#transferModalStep'),body=overlay.querySelector('#transferModalBody'),back=overlay.querySelector('#transferModalBack'),next=overlay.querySelector('#transferModalNext');
  const customersWithDocs=customers.filter(c=>reports.some(r=>String(r.contractor||'').trim()===String(c.name||'').trim()));
  function draw(){
    step.textContent=`SCHRITT ${state.step} VON 3`;
    back.style.visibility=state.step===1?'hidden':'visible';
    next.style.display=state.step===3?'':'none';
    if(state.step===1){
      title.textContent='Kunde auswählen';
      body.innerHTML=customersWithDocs.length?customersWithDocs.map((c,i)=>`<button type="button" class="transferChoice ${state.customer?.id===c.id?'selected':''}" data-customer-index="${i}">${esc(cleanCustomerDisplayName(c.name))}<span>›</span></button>`).join(''):'<p>Es gibt noch keine Kunden mit Tagelohnnachweisen.</p>';
      next.textContent='Weiter';next.disabled=!state.customer;
      body.querySelectorAll('[data-customer-index]').forEach(b=>b.onclick=()=>{state.customer=customersWithDocs[Number(b.dataset.customerIndex)];state.project=null;state.selected=[];state.step=2;draw();});
    }else if(state.step===2){
      title.textContent='Bauvorhaben auswählen';
      const projects=[...new Set(reports.filter(r=>String(r.contractor||'').trim()===String(state.customer?.name||'').trim()).map(r=>String(r.project||'Ohne Bauvorhaben').trim()||'Ohne Bauvorhaben'))].sort((a,b)=>a.localeCompare(b,'de'));
      body.innerHTML=projects.map((p,i)=>`<button type="button" class="transferChoice ${state.project===p?'selected':''}" data-project-index="${i}">${esc(p)}<span>›</span></button>`).join('')||'<p>Keine Bauvorhaben vorhanden.</p>';
      next.textContent='Weiter';next.disabled=!state.project;
      body.querySelectorAll('[data-project-index]').forEach(b=>b.onclick=()=>{state.project=projects[Number(b.dataset.projectIndex)];state.selected=[];state.step=3;draw();});
    }else{
      title.textContent='Tagelohnnachweise auswählen';
      const docs=reports.map((r,i)=>({r,i})).filter(({r})=>String(r.contractor||'').trim()===String(state.customer?.name||'').trim()&&(String(r.project||'Ohne Bauvorhaben').trim()||'Ohne Bauvorhaben')===state.project).sort((a,b)=>String(b.r.date||'').localeCompare(String(a.r.date||'')));
      body.innerHTML=docs.length?docs.map(({r,i})=>`<label class="transferDocumentChoice"><input type="checkbox" value="${i}" ${state.selected.includes(i)?'checked':''}><span><strong>${esc(formatDate(r.date)||'Ohne Datum')}</strong><small>${r.signed?'✓ Unterschrieben':'Nicht unterschrieben'}${r.pdfCreated?' · PDF erstellt':''}</small></span></label>`).join(''):'<p>Keine Nachweise vorhanden.</p>';
      next.textContent='Per E-Mail senden';next.disabled=!state.selected.length;
      body.querySelectorAll('input[type=checkbox]').forEach(ch=>ch.onchange=()=>{const i=Number(ch.value);state.selected=ch.checked?[...state.selected,i]:state.selected.filter(x=>x!==i);next.disabled=!state.selected.length;});
    }
  }
  back.onclick=()=>{if(state.step>1){state.step--;draw();}};
  next.onclick=()=>{
    if(state.step<3){state.step++;draw();return;}
    const selected=[...state.selected];overlay.remove();exportSelectedTagelohns(selected);
  };
  overlay.hidden=false;draw();
}
function downloadTransferFile(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function renderTransferSelection(){
  const l=$('list');
  if(!l)return;
  const items=[...l.querySelectorAll('.reportRow')];
  items.forEach(row=>{
    const button=row.querySelector('button');
    if(!button)return;
    const match=button.getAttribute('onclick')||'';
    const indexMatch=match.match(/openReport\((\d+)\)/);
    if(!indexMatch)return;
    const i=Number(indexMatch[1]);
    const check=document.createElement('input');
    check.type='checkbox';check.className='tagelohnTransferCheck';check.dataset.reportIndex=String(i);
    check.setAttribute('aria-label','Nachweis auswählen');
    row.prepend(check);
  });
  const bar=document.createElement('div');bar.className='transferSelectionBar';
  bar.innerHTML='<span>Nachweise auswählen</span><button type="button" id="sendSelectedTagelohns" class="primary">Auswahl per E-Mail senden</button>';
  l.prepend(bar);
}
function importTagelohnTransfer(file){
  return file.text().then(text=>{
    const payload=JSON.parse(text);
    const incomingDocs=payload?.documents || (payload?.document?[payload.document]:null);
    if(payload?.format!=='baustellen-app-tagelohn-transfer'||payload?.version!==1||
       !Array.isArray(incomingDocs)||!incomingDocs.length){
      throw new Error('Diese Datei ist keine gültige Tagelohn-Übergabedatei.');
    }
    let added=0,updated=0,skipped=0;
    // Kundenstammdaten aus der Sicherungsdatei auf dem Zielgerät ergänzen.
    // Bestehende Kundendaten bleiben erhalten; fehlende Angaben und Bauvorhaben werden ergänzt.
    if(Array.isArray(payload.customers)){
      payload.customers.forEach(rawCustomer=>{
        if(!rawCustomer||!String(rawCustomer.name||'').trim())return;
        const incomingCustomer={...rawCustomer,name:String(rawCustomer.name).trim()};
        const existing=customers.find(c=>String(c.name||'').trim().toLowerCase()===incomingCustomer.name.toLowerCase());
        if(existing){
          if(!String(existing.address||'').trim()&&incomingCustomer.address)existing.address=incomingCustomer.address;
          if(!String(existing.email||'').trim()&&incomingCustomer.email)existing.email=incomingCustomer.email;
          existing.projects=Array.isArray(existing.projects)?existing.projects:[];
          (Array.isArray(incomingCustomer.projects)?incomingCustomer.projects:[]).forEach(project=>{
            if(project&&!existing.projects.some(p=>String(p).toLowerCase()===String(project).toLowerCase()))existing.projects.push(project);
          });
        }else{
          incomingCustomer.id=incomingCustomer.id||('cust_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8));
          incomingCustomer.projects=Array.isArray(incomingCustomer.projects)?incomingCustomer.projects:[];
          customers.push(incomingCustomer);
        }
      });
      persistCustomers();
    }
    incomingDocs.forEach(raw=>{
      if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
      const incoming={...raw};const transferId=ensureTransferId(incoming);
      const found=reports.findIndex(r=>r?._transferId===transferId);
      if(found>=0){
        const current=reports[found],merged={...current,...incoming};
        if(current.signed && !incoming.signed){
          merged.signature=current.signature;merged.signed=true;merged.signedAt=current.signedAt;
        }
        reports[found]=merged;updated++;
      }else{reports.unshift(incoming);added++;}
    });
    if(!added&&!updated){alert('Keine gültigen Nachweise in der Datei gefunden.');return;}
    save();
    alert(`${added} neue Nachweise importiert, ${updated} vorhandene Nachweise aktualisiert.${skipped?' '+skipped+' übersprungen.':''}`);
    archiveSelectedContractor=null;archiveSelectedProject=null;documentSendMode=false;
    render();show('archive');
  });
}
document.addEventListener('click',function(event){
  if(event.target.closest('#startDocumentSend')){
    event.preventDefault();openSendWizard();
  }
  if(event.target.closest('#importTagelohnFile')){
    event.preventDefault();$('tagelohnTransferFile')?.click();
  }
});
document.addEventListener('change',function(event){
  if(event.target?.id!=='tagelohnTransferFile')return;
  const file=event.target.files?.[0];
  event.target.value='';
  if(!file)return;
  importTagelohnTransfer(file).catch(err=>{
    console.error(err);
    alert('Import fehlgeschlagen: '+(err?.message||err));
  });
});

// Merkt sich den zuletzt geöffneten/geschlossenen Zustand der Auftraggeber- und Baustellenordner.
const archiveStateKey='tagelohnArchiveState';
function getArchiveState(){
  try{return JSON.parse(localStorage.getItem(archiveStateKey)||'{}')||{};}catch(e){return {};}
}
function setArchiveState(key,isOpen){
  const state=getArchiveState();
  state[key]=!!isOpen;
  localStorage.setItem(archiveStateKey,JSON.stringify(state));
}
function archiveKey(type,contractor,project=''){
  return type+'|'+String(contractor||'').trim()+'|'+String(project||'').trim();
}

// iPhone-/Touch-freundliches Wischen zum Löschen.
// Die rote Löschen-Aktion erscheint ERST nach einem echten Wisch nach links.
// Es werden keine permanent sichtbaren Löschen-Buttons unter den Einträgen angezeigt.
let activeSwipeClose=null;
let reportSelectionMode=false;
let selectedReportIndexes=new Set();
function enableSwipeDelete(target,onDelete){
  if(!target)return;
  target.classList.add('swipeTarget');
  const wrap=document.createElement('div'); wrap.className='swipeWrap';
  const content=document.createElement('div'); content.className='swipeContent';
  while(target.firstChild) content.appendChild(target.firstChild);
  const del=document.createElement('button');
  del.type='button'; del.className='swipeDelete'; del.setAttribute('aria-label','Löschen');
  del.innerHTML='<span class="swipeDeleteIcon" aria-hidden="true">×</span>';
  wrap.append(content,del); target.appendChild(wrap);

  const max=64;
  let startX=0,startY=0,startOffset=0,currentX=0,dragging=false,horizontal=false,moved=false,suppressClick=false;
  const setX=x=>{currentX=Math.max(-max,Math.min(0,x));content.style.transform=`translate3d(${currentX}px,0,0)`};
  const close=()=>{setX(0);target.classList.remove('swipeOpen');if(activeSwipeClose===close)activeSwipeClose=null};
  const open=()=>{if(activeSwipeClose&&activeSwipeClose!==close)activeSwipeClose();setX(-max);target.classList.add('swipeOpen');activeSwipeClose=close};

  content.addEventListener('touchstart',e=>{
    if(activeSwipeClose&&activeSwipeClose!==close)activeSwipeClose();
    const t=e.touches?.[0]; if(!t)return;
    startX=t.clientX; startY=t.clientY; startOffset=currentX; dragging=true; horizontal=false; moved=false;
  },{passive:true});
  content.addEventListener('touchmove',e=>{
    if(!dragging)return; const t=e.touches?.[0]; if(!t)return;
    const dx=t.clientX-startX,dy=t.clientY-startY;
    if(!horizontal){
      if(Math.abs(dx)<6&&Math.abs(dy)<6)return;
      if(Math.abs(dy)>Math.abs(dx)){dragging=false;return;}
      horizontal=true;
    }
    if(horizontal){e.preventDefault();moved=true;setX(startOffset+dx)}
  },{passive:false});
  const finish=()=>{
    if(!dragging)return; dragging=false;
    if(horizontal&&moved){suppressClick=true;currentX < -max/2 ? open() : close();setTimeout(()=>suppressClick=false,300)}
  };
  content.addEventListener('touchend',finish,{passive:true});
  content.addEventListener('touchcancel',()=>{dragging=false;currentX<-max/2?open():close()},{passive:true});

  content.addEventListener('click',e=>{
    if(suppressClick){e.preventDefault();e.stopPropagation();suppressClick=false;return}
    if(target.classList.contains('swipeOpen')){close();e.preventDefault();e.stopPropagation()}
  },true);
  del.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const message=target.dataset.deleteConfirm||'Wirklich löschen?';if(confirm(message)){close();onDelete()}});
  target._closeSwipe=close;
  return {close};
}

function removeReport(index){
  if(index<0||index>=reports.length)return;
  reports.splice(index,1);save();render();
}
function removeProject(contractor,project){
  reports=reports.filter(r=>(r.contractor||'Unbekannter Auftraggeber').trim()!==contractor || (r.project||'Ohne Bauvorhaben').trim()!==project);
  selectedReportIndexes.clear();reportSelectionMode=false;save();render();
}
function removeContractor(contractor){
  reports=reports.filter(r=>(r.contractor||'Unbekannter Auftraggeber').trim()!==contractor);
  save();render();
}
function renderTagelohnHome(){
  const root=$('tagelohnCustomerList');
  if(!root)return;
  root.innerHTML='';
  const groups=new Map();
  reports.forEach(r=>{
    const customer=(r.contractor||'Unbekannter Auftraggeber').trim()||'Unbekannter Auftraggeber';
    groups.set(customer,(groups.get(customer)||0)+1);
  });
  if(!groups.size){
    root.innerHTML='<div class="panel emptyState"><div class="emptyIcon">📋</div><b>Noch keine Nachweise</b><small>Gespeicherte Tagelohnnachweise erscheinen hier.</small></div>';
    return;
  }
  [...groups.entries()].sort((a,b)=>a[0].localeCompare(b[0],'de')).forEach(([customer])=>{
    const btn=document.createElement('button');
    btn.type='button';
    btn.className='customerArchiveButton';
    btn.innerHTML=`<span><strong>${esc(customer)}</strong></span><b>›</b>`;
    btn.onclick=()=>{
      archiveSelectedContractor=customer;
      archiveSelectedProject=null;
      render();
      show('archive');
    };
    root.append(btn);
  });
}

function render(){
  const l=$('list');
  const title=$('archiveTitle'), hint=$('archiveHint'), back=$('homeBtn');
  // Archive markup may be absent in a temporarily mounted/alternate view.
  if(!l)return;

  if(title){
    title.textContent = archiveSelectedProject
      ? archiveSelectedProject
      : (archiveSelectedContractor ? archiveSelectedContractor : 'Kunden');
  }

  if(hint){ hint.textContent = ''; }

  if(back){
    back.textContent = archiveSelectedProject
      ? 'Bauvorhaben'
      : (archiveSelectedContractor ? 'Kunden' : 'Tagelohn');
  }

  if(!reports.length){
    l.innerHTML='<div class="panel emptyState"><div class="emptyIcon">▤</div><b>Noch keine Nachweise</b><small>Gespeicherte Tagelohnnachweise erscheinen hier.</small></div>';
    return;
  }

  const groups=new Map();
  reports.forEach((r,i)=>{
    const contractor=(r.contractor||'Unbekannter Auftraggeber').trim()||'Unbekannter Auftraggeber';
    const project=(r.project||'Ohne Bauvorhaben').trim()||'Ohne Bauvorhaben';
    if(!groups.has(contractor))groups.set(contractor,new Map());
    if(!groups.get(contractor).has(project))groups.get(contractor).set(project,[]);
    groups.get(contractor).get(project).push({r,i});
  });

  l.innerHTML='';

  /* Ebene 1: Nur Kunden */
  if(!archiveSelectedContractor){
    [...groups.entries()]
      .sort((a,b)=>a[0].localeCompare(b[0],'de'))
      .forEach(([contractor,projects])=>{
        const btn=document.createElement('button');
        btn.type='button';
        btn.className='customerArchiveButton';
        btn.innerHTML=`<span><strong>${esc(contractor)}</strong></span><b>›</b>`;
        btn.onclick=()=>{
          archiveSelectedContractor=contractor;
          archiveSelectedProject=null;
          render();
          show('archive');
        };
        l.append(btn);
      });
    return;
  }

  const projects=groups.get(archiveSelectedContractor);
  if(!projects){
    archiveSelectedContractor=null;
    archiveSelectedProject=null;
    render();
    return;
  }

  /* Ebene 2: Bauvorhaben des gewählten Kunden */
  if(!archiveSelectedProject){
    [...projects.entries()]
      .sort((a,b)=>a[0].localeCompare(b[0],'de'))
      .forEach(([project,items])=>{
        const btn=document.createElement('button');
        btn.type='button';
        btn.className='projectSelectButton';
        btn.innerHTML=`<span class="projectSelectIcon">▣</span><span><strong>${esc(project)}</strong><small>${items.length} ${items.length===1?'Nachweis':'Nachweise'}</small></span><b>›</b>`;
        btn.onclick=()=>{
          archiveSelectedProject=project;reportSelectionMode=false;selectedReportIndexes.clear();
          render();
          show('archive');
        };
        const swipeRow=document.createElement('div');
        swipeRow.className='projectSwipeRow';
        swipeRow.dataset.deleteConfirm=`Bauvorhaben „${project}“ und alle ${items.length} dazugehörigen Tagelohnnachweise wirklich löschen?`;
        swipeRow.append(btn);
        enableSwipeDelete(swipeRow,()=>removeProject(archiveSelectedContractor,project));
        l.append(swipeRow);
      });
    return;
  }

  /* Ebene 3: Nachweise des Bauvorhabens – neueste zuerst */
  const items=projects.get(archiveSelectedProject)||[];
  const selectionBar=document.createElement('div');
  selectionBar.className='reportBulkToolbar';
  selectionBar.innerHTML=reportSelectionMode
    ? `<button type="button" class="secondary" id="cancelReportSelection">Abbrechen</button><span class="reportBulkCount">${selectedReportIndexes.size} ausgewählt</span><button type="button" class="primary" id="shareSelectedReports" ${selectedReportIndexes.size?'':'disabled'}>Sichern/Teilen</button><button type="button" class="danger" id="deleteSelectedReports" ${selectedReportIndexes.size?'':'disabled'}>Ausgewählte löschen</button>`
    : '<button type="button" class="secondary" id="startReportSelection">Auswählen</button>';
  l.append(selectionBar);
  selectionBar.querySelector('#startReportSelection')?.addEventListener('click',()=>{reportSelectionMode=true;selectedReportIndexes.clear();render();});
  selectionBar.querySelector('#cancelReportSelection')?.addEventListener('click',()=>{reportSelectionMode=false;selectedReportIndexes.clear();render();});
  selectionBar.querySelector('#shareSelectedReports')?.addEventListener('click',async()=>{
    const indexes=[...selectedReportIndexes].filter(i=>reports[i]);
    if(!indexes.length)return;
    if(!navigator.share){alert('Das Teilen von PDF-Dateien wird von diesem Browser nicht unterstützt.');return;}
    const button=selectionBar.querySelector('#shareSelectedReports');
    button.disabled=true;button.textContent='PDFs werden vorbereitet …';
    try{
      const files=[];
      for(const index of indexes){
        const report=reports[index];
        const result=await createPdf({dataOverride:report,saveReport:false,returnBlob:true});
        if(!result?.blob)throw new Error('Eine PDF konnte nicht erstellt werden.');
        files.push(new File([result.blob],result.filename,{type:'application/pdf'}));
      }
      if(navigator.canShare && !navigator.canShare({files}))throw new Error('Das Gerät unterstützt das gemeinsame Teilen dieser PDF-Dateien nicht.');
      const dates=[...new Set(indexes.map(i=>shortDate(reports[i]?.date)).filter(Boolean))];
      const mailSubject=dates.length===1?`Tagelohn vom ${dates[0]}`:`Tagelohnnachweise vom ${dates.join(', ')}`;
      await navigator.share({files});
      const outcome=await askPdfShareOutcome(files.length);
      if(outcome==='sent'||outcome==='saved'){
        markReportsShareOutcome(indexes,outcome);
        await save();
        reportSelectionMode=false;selectedReportIndexes.clear();render();
        const label=outcome==='sent'?'als per E-Mail versendet':'in OneDrive gespeichert';
        alert(`${files.length} Nachweis${files.length===1?'':'e'} am ${new Date().toLocaleString('de-DE')} ${label} bestätigt.`);
      }
    }catch(error){
      if(error?.name!=='AbortError'){console.error(error);alert('Die PDFs konnten nicht gemeinsam geteilt werden: '+error.message);}
    }finally{if(button.isConnected){button.disabled=false;button.textContent='Sichern/Teilen';}}
  });
  selectionBar.querySelector('#deleteSelectedReports')?.addEventListener('click',()=>{
    const indexes=[...selectedReportIndexes];if(!indexes.length)return;
    if(!confirm(`${indexes.length} ausgewählte Tagelohnnachweise endgültig löschen?`))return;
    const remove=new Set(indexes);reports=reports.filter((_,index)=>!remove.has(index));
    reportSelectionMode=false;selectedReportIndexes.clear();save();render();
  });
  items
    .slice()
    .sort((a,b)=>String(b.r.date||'').localeCompare(String(a.r.date||'')))
    .forEach(({r,i})=>{
      const row=document.createElement('div');
      row.className='reportRow'+(reportSelectionMode?' isSelecting':'');
      const signed=!!r.signed;
      const signedTime=r.signedAt?` – ${esc(new Date(r.signedAt).toLocaleString('de-DE'))}`:'';
      const signedBadge=`<span class="reportStatus ${signed?'isSigned':'isDraft'}">${signed?`✓ Unterschrieben${signedTime}`:'Nicht unterschrieben'}</span>`;
      const pdfTime=r.pdfCreatedAt?` – ${esc(new Date(r.pdfCreatedAt).toLocaleString('de-DE'))}`:'';
      const pdfBadge=(!r.sent&&!r.onedriveSaved)
        ? (r.pdfCreated
            ? `<span class="reportStatus isPdfCreated">✓ PDF erstellt${pdfTime}</span>`
            : `<span class="reportStatus isPdfMissing">PDF noch nicht erstellt</span>`)
        : '';
      const sentBadge=r.sent
        ? `<span class="reportStatus isShareConfirmed">✓ PDF per E-Mail gesendet – ${esc(r.sentAt?new Date(r.sentAt).toLocaleString('de-DE'):'Zeit unbekannt')}</span>`
        : '';
      const onedriveBadge=r.onedriveSaved
        ? `<span class="reportStatus isShareConfirmed">✓ PDF auf OneDrive gespeichert – ${esc(r.onedriveSavedAt?new Date(r.onedriveSavedAt).toLocaleString('de-DE'):'Zeit unbekannt')}</span>`
        : '';
      row.innerHTML=`${reportSelectionMode?`<label class="reportBulkCheck"><input type="checkbox" ${selectedReportIndexes.has(i)?'checked':''} aria-label="Tagelohn auswählen"></label>`:''}<div class="reportMain"><div class="reportTopLine"><div class="reportDateLine"><strong>${esc(formatDate(r.date)||'Ohne Datum')}</strong></div>${reportSelectionMode?'':`<div class="reportRowActions"><button type="button" class="openReport">Datei öffnen</button><button type="button" class="sendReportPdf" ${r.pdfCreated===true?'':'disabled title="PDF wurde noch nicht erstellt"'}>Sichern/Teilen</button></div>`}</div><div class="reportStatusLine"><div class="reportStatusStack">${signedBadge}${pdfBadge}${sentBadge}${onedriveBadge}</div></div></div>`;
      if(reportSelectionMode){
        const checkbox=row.querySelector('input[type="checkbox"]');
        checkbox.addEventListener('change',()=>{if(checkbox.checked)selectedReportIndexes.add(i);else selectedReportIndexes.delete(i);render();});
        row.addEventListener('click',e=>{if(e.target!==checkbox){checkbox.checked=!checkbox.checked;checkbox.dispatchEvent(new Event('change'));}});
      }else{
        row.querySelector('.openReport').onclick=()=>{
          editingReportIndex=i;
          tagelohnReadOnly=false;
          fill(r);
          renderSummary();
          show('summaryScreen');
          updateTagelohnSummarySignatureStatus();
        };
        row.querySelector('.sendReportPdf').onclick=async()=>{
          if(r.pdfCreated!==true){alert('Für diesen Tagelohn wurde noch keine PDF erstellt.');return;}
          try{
            const result=await createPdf({dataOverride:r,saveReport:false,returnBlob:true});
            if(!result?.blob)throw new Error('PDF konnte nicht erstellt werden.');
            const file=new File([result.blob],result.filename,{type:'application/pdf'});
            const mailSubject=`Tagelohn vom ${shortDate(r.date)||'ohne Datum'}`;
            await navigator.share({files:[file]});
            const outcome=await askPdfShareOutcome(1);
            if(outcome==='sent'||outcome==='saved'){
              markReportsShareOutcome([i],outcome);await save();render();
            }
          }catch(error){if(error?.name!=='AbortError')alert('PDF konnte nicht geteilt werden: '+error.message);}
        };
        enableSwipeDelete(row,()=>removeReport(i));
      }
      l.append(row);
    });

  if(!items.length){
    l.innerHTML='<div class="panel emptyState"><div class="emptyIcon">▤</div><b>Noch keine Nachweise</b><small>Für dieses Bauvorhaben wurden noch keine Nachweise erstellt.</small></div>';
  }
}

function formatDate(iso){if(!iso)return '';let d=new Date(iso+'T12:00:00');return new Intl.DateTimeFormat('de-DE',{weekday:'long',day:'2-digit',month:'long',year:'numeric'}).format(d).replace(/^./,m=>m.toUpperCase())}
function shortDate(iso){if(!iso)return '';let d=new Date(iso+'T12:00:00');return `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.${d.getFullYear()}`}

function splitLines(text){return String(text||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)}
function fitText(font,text,maxWidth,startSize=10,minSize=7){let size=startSize;while(size>minSize && font.widthOfTextAtSize(text,size)>maxWidth)size-=.25;return size}
function drawWrapped(page,font,text,x,y,maxWidth,size=9,lineGap=2,maxLines=8){let words=String(text||'').split(/\s+/).filter(Boolean),line='',lines=[];for(const word of words){let test=line?line+' '+word:word;if(font.widthOfTextAtSize(test,size)<=maxWidth)line=test;else{if(line)lines.push(line);line=word}}if(line)lines.push(line);lines=lines.slice(0,maxLines);lines.forEach((ln,i)=>page.drawText(ln,{x,y:y-i*(size+lineGap),size,font}));}

function cleanFilenamePart(value){
  return String(value||'')
    .replace(/\\/g,'-').replace(/[\\/:*?"<>|]/g,'-')
    .replace(/\s+/g,' ').replace(/\s*-\s*/g,' - ')
    .trim().replace(/^[.\s]+|[.\s]+$/g,'');
}
function cleanContractorName(value){
  let s=String(value||'').trim();
  // Rechtsformen nur am Ende entfernen.
  s=s.replace(/\s*(GmbH\s*&\s*Co\.\s*KG|GmbH\s*&\s*Co\s*KG|GmbH|AG|UG(?:\s*\(haftungsbeschränkt\))?|e\.\s*K\.?|eK|KG|OHG|GbR|SE)\s*$/i,'');
  return s.trim().replace(/[,&.\-\s]+$/,'');
}
function pdfFilename(data){
  const customer=cleanFilenamePart(cleanContractorName(data.contractor))||'Auftraggeber';
  const raw=String(data.date||'').trim();
  // HTML-Datumsfeld: YYYY-MM-DD. Das Jahr wird vollständig aus dem ausgewählten Datum gelesen.
  let date='';
  const m=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(m){date=`${m[3]}.${m[2]}.${m[1].slice(-2)}`;}
  else {
    const fullDate=shortDate(raw);
    const parts=fullDate.split('.');
    date=parts.length===3 ? `${parts[0]}.${parts[1]}.${parts[2].slice(-2)}` : fullDate;
  }
  const project=cleanFilenamePart(data.project)||'Bauvorhaben';
  return `${customer} - TL ${date} - ${project}.pdf`;
}


async function renderTagelohnPdfPages(blob){
  const host=$('tagelohnPdfPages');
  if(!host)return;
  host.innerHTML='<div class="pdfPreviewLoading">PDF-Seiten werden geladen …</div>';
  if(!window.pdfjsLib){
    host.innerHTML='<p class="pdfPreviewError">Die Seitenvorschau konnte nicht geladen werden. Bitte „PDF vollständig öffnen“ verwenden.</p>';
    return;
  }
  try{
    pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const bytes=await blob.arrayBuffer();
    const pdfDoc=await pdfjsLib.getDocument({data:new Uint8Array(bytes)}).promise;
    host.innerHTML='';
    for(let pageNumber=1;pageNumber<=pdfDoc.numPages;pageNumber++){
      const page=await pdfDoc.getPage(pageNumber);
      const baseViewport=page.getViewport({scale:1});
      const availableWidth=Math.max(280,(host.clientWidth||window.innerWidth)-56);
      const scale=availableWidth/baseViewport.width;
      const viewport=page.getViewport({scale});
      const section=document.createElement('section');
      section.className='pdfPreviewPage';
      const label=document.createElement('div');
      label.className='pdfPreviewPageLabel';
      label.textContent=`Seite ${pageNumber} von ${pdfDoc.numPages}`;
      const canvas=document.createElement('canvas');
      canvas.className='pdfPreviewCanvas';
      const context=canvas.getContext('2d',{alpha:false});
      const outputScale=Math.min(window.devicePixelRatio||1,2);
      canvas.width=Math.floor(viewport.width*outputScale);
      canvas.height=Math.floor(viewport.height*outputScale);
      canvas.style.width=`${Math.floor(viewport.width)}px`;
      canvas.style.height=`${Math.floor(viewport.height)}px`;
      await page.render({canvasContext:context,viewport,transform:outputScale!==1?[outputScale,0,0,outputScale,0,0]:null,background:'rgb(255,255,255)'}).promise;
      section.append(label,canvas);
      host.append(section);
    }
    // Vorschau-eigener Scrollcontainer (iPad Safari) nach dem Rendern an den Anfang setzen.
    const previewScreen=$('tagelohnPdfPreview');
    if(previewScreen) previewScreen.scrollTop=0;
  }catch(error){
    console.error('PDF-Vorschau konnte nicht gerendert werden:',error);
    host.innerHTML='<p class="pdfPreviewError">Die Seitenvorschau konnte nicht vollständig geladen werden. Bitte „PDF vollständig öffnen“ verwenden.</p>';
  }
}

let tagelohnPreviewBlob=null, tagelohnPreviewUrl=null, tagelohnPreviewFilename='', tagelohnPreviewPageCount=1;
const openTagelohnPdfFull=$('openTagelohnPdfFull');
if(openTagelohnPdfFull)openTagelohnPdfFull.onclick=()=>{
  if(!tagelohnPreviewUrl || !tagelohnPreviewBlob)return;
  // iPad-Safari blockiert window.open() häufig oder liefert bei "noopener"
  // absichtlich null zurück. Die PDF deshalb in derselben Registerkarte öffnen:
  // kein Pop-up, keine Safari-Freigabe nötig. Mit "Zurück" im Browser gelangt
  // der Nutzer wieder zur App.
  window.location.assign(tagelohnPreviewUrl);
};
async function createPdf(options={}){
  const data=options.dataOverride ? {...options.dataOverride} : collect();
  if(!options.dataOverride) syncCustomerEmail(data);
  const markCurrentTagelohnPdfCreated=()=>{
    if(editingReportIndex===null || !reports[editingReportIndex])return;
    reports[editingReportIndex]={
      ...reports[editingReportIndex],
      pdfCreated:true,
      pdfCreatedAt:new Date().toISOString()
    };
    save();
    render();
  };
  // Auch beim direkten Erstellen einer PDF wird der aktuelle Nachweis in der
  // App gespeichert. So bleibt er unter "Nachweise" erhalten, unabhängig
  // davon, ob der Benutzer den anschließenden Datei-Speicherdialog abbricht.
  if(options.saveReport!==false){
    if(editingReportIndex!==null && reports[editingReportIndex]){
      const previous=reports[editingReportIndex];
      reports[editingReportIndex]={...previous,...data};
    }else{
      reports.unshift(data);
      editingReportIndex=0;
    }
    save();
    render();
  }
  if(!window.PDFLib){alert('PDF-Bibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen.');return false}
  const btn=$('pdf');btn.disabled=true;btn.textContent='PDF wird erstellt …';
  let fileHandle=null;
  try{
    // Den nativen Speichern-Dialog verwenden, wenn der Browser ihn unterstützt.
    // Auf iPhone/iPad (Safari) gibt es showSaveFilePicker nicht; dort verwenden wir
    // anschließend den System-Teilen-Dialog, über den der Benutzer 'In Dateien sichern'
    // und den Zielordner auswählen kann.
    if(options.askLocation && 'showSaveFilePicker' in window){
      fileHandle=await window.showSaveFilePicker({
        suggestedName:pdfFilename(data),
        types:[{description:'PDF-Datei',accept:{'application/pdf':['.pdf']}}]
      });
    }
    const {PDFDocument,StandardFonts,rgb}=PDFLib;
    const bytes=await fetch('OriginalTemplate.pdf',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Vorlage nicht gefunden');return r.arrayBuffer()});
    const pdf=await PDFDocument.load(bytes); const page=pdf.getPages()[0]; const W=page.getWidth(),H=page.getHeight();
    const normal=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
    function cover(x,yTop,w,h){page.drawRectangle({x,y:H-yTop-h,width:w,height:h,color:rgb(1,1,1)})}
    cover(225,94,165,18);cover(50,140,220,22);cover(50,165,150,40);
    const dateText=formatDate(data.date),dateSize=fitText(normal,dateText,145,9.5,7.5);
    page.drawText(dateText,{x:(W-normal.widthOfTextAtSize(dateText,dateSize))/2,y:H-108,size:dateSize,font:normal});
    if(data.contractor)page.drawText(data.contractor,{x:54,y:H-158,size:11,font:bold});
    splitLines(data.address).slice(0,2).forEach((ln,i)=>page.drawText(ln,{x:54,y:H-(180+i*20),size:9.5,font:normal}));
    if(data.email){cover(50,205,220,18);page.drawText(data.email,{x:54,y:H-220,size:9.5,font:normal});}
    cover(180,241,375,24);drawWrapped(page,normal,data.project||'',198,H-263,350,9.5,1,2);
    const rowTop=H-320,rowStep=20;
    data.employees.slice(0,12).forEach((e,i)=>{const y=rowTop-i*rowStep,hours=(parseHoursValue(e.hours)).toFixed(2).replace('.',',');if(hours!=='0,00')page.drawText(hours,{x:84,y,size:9.5,font:normal});if(e.service||e.activity)drawWrapped(page,normal,e.service||e.activity,145,y,92,9.2,1,2);if(e.name)page.drawText(e.name,{x:247,y,size:9.5,font:normal});if(e.start)page.drawText(e.start,{x:412,y,size:9.5,font:normal});if(e.end)page.drawText(e.end,{x:466,y,size:9.5,font:normal});if(Number(e.pause))page.drawText(String(e.pause),{x:517,y,size:9.5,font:normal})});
    const contentTop=H-565;
    data.works.slice(0,12).forEach((v,i)=>drawWrapped(page,normal,'• '+v,54,contentTop-i*14,285,9.2,1,2));

    // Material: bis zu zehn Positionen direkt auf dem Tagelohnnachweis.
    // Bei mehr als zehn Positionen wird eine separate, gebrandete Materialliste
    // mit sämtlichen Positionen als Anhang an dieselbe PDF angefügt.
    const materialRows=Array.isArray(data.materials)?data.materials:[];
    const parseMaterialRow=(entry)=>{
      const raw=String(entry??'').trim();
      const match=raw.match(/^(.*?)\s*[–—-]\s*(\d+(?:[.,]\d+)?)\s*([\p{L}]+)?\s*$/u);
      return {material:match?match[1].trim():raw,quantity:match?`${match[2].replace('.',',')}${match[3]?' '+match[3]:''}`:''};
    };
    const wrapMaterialText=(font,text,maxWidth,size)=>{
      const words=String(text||'').split(/\s+/).filter(Boolean);
      const lines=[]; let line='';
      for(const word of words){
        const candidate=line?line+' '+word:word;
        if(font.widthOfTextAtSize(candidate,size)<=maxWidth) line=candidate;
        else { if(line) lines.push(line); line=word; }
      }
      if(line) lines.push(line);
      return lines.length?lines:[''];
    };
    const mainMaterialEntries=materialRows.map(entry=>{
      const parsed=parseMaterialRow(entry);
      return {...parsed,lines:wrapMaterialText(normal,parsed.material,152,9.2)};
    });
    const mainMaterialLineCount=mainMaterialEntries.reduce((sum,item)=>sum+item.lines.length,0);
    let materialAppendixPageCount=0;
    if(mainMaterialLineCount<=10){
      let lineOffset=0;
      mainMaterialEntries.forEach(item=>{
        const y=contentTop-lineOffset*12.5;
        if(item.quantity) drawWrapped(page,normal,item.quantity,355,y,38,9.2,1,1);
        item.lines.forEach((line,lineIndex)=>{
          page.drawText(line,{x:398,y:y-lineIndex*12.5,size:9.2,font:normal});
        });
        lineOffset+=item.lines.length;
      });
    }else{
      // Nur den Inhalt der Materialspalte abdecken, die Tabellenüberschrift bleibt erhalten.
      // Nur den Innenbereich der Materialspalte abdecken. Die ursprüngliche
      // Tabellenbegrenzung wird anschließend neu gezeichnet, damit keine Linien
      // durch das weiße Abdeckfeld verschwinden.
      page.drawRectangle({x:346,y:H-565-10*14-8,width:210,height:151,color:rgb(1,1,1)});
      const note='Siehe zusätzliche Materialliste';
      const noteSize=fitText(bold,note,190,9.2,7.5);
      page.drawText(note,{x:365,y:contentTop-3,size:noteSize,font:bold});
      // Die weiße Fläche schneidet die untere Tabellenlinie an.
      // Diese Linie deshalb nach dem Abdecken vollständig neu zeichnen.
      page.drawLine({start:{x:31,y:H-709},end:{x:W-40,y:H-709},thickness:0.8,color:rgb(0.35,0.35,0.35)});

      const logoBytes=await fetch('dahlmann-erdbau-logo.jpg',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Firmenlogo für Materialliste nicht gefunden');return r.arrayBuffer()});
      const logo=await pdf.embedJpg(logoBytes);
      const appendixEntries=materialRows.map(entry=>{
        const parsed=parseMaterialRow(entry);
        const lines=wrapMaterialText(normal,parsed.material,Math.max(100,W-234),9.2);
        return {...parsed,lines};
      });
      const materialAppendixChunks=[];
      let currentChunk=[],currentHeight=0;
      appendixEntries.forEach((item,index)=>{
        const rowHeight=Math.max(17,item.lines.length*11.5+6);
        if(currentChunk.length && currentHeight+rowHeight>555){
          materialAppendixChunks.push(currentChunk);
          currentChunk=[]; currentHeight=0;
        }
        currentChunk.push({...item,position:index+1,rowHeight});
        currentHeight+=rowHeight;
      });
      if(currentChunk.length)materialAppendixChunks.push(currentChunk);
      materialAppendixPageCount=materialAppendixChunks.length;
      materialAppendixChunks.forEach((chunk,pageIndex)=>{
        const listPage=pdf.addPage([W,H]);
        const pageNo=pageIndex+1;
        listPage.drawText('Materialliste',{x:54,y:H-75,size:21,font:bold});
        listPage.drawImage(logo,{x:W-180,y:H-145,width:112,height:81});
        listPage.drawText(`Zum Tagelohnnachweis vom ${shortDate(data.date)}`,{x:54,y:H-105,size:10,font:bold});
        if(data.contractor)listPage.drawText(`Auftraggeber: ${data.contractor}`,{x:54,y:H-125,size:9.5,font:normal});
        if(data.project)drawWrapped(listPage,normal,`Bauvorhaben: ${data.project}`,54,H-143,W-250,9.5,1,2);
        listPage.drawLine({start:{x:54,y:H-170},end:{x:W-54,y:H-170},thickness:1,color:rgb(0.72,0.76,0.81)});
        listPage.drawText('Pos.',{x:58,y:H-193,size:9,font:bold});
        listPage.drawText('Menge',{x:100,y:H-193,size:9,font:bold});
        listPage.drawText('Material / Bezeichnung',{x:180,y:H-193,size:9,font:bold});
        listPage.drawLine({start:{x:54,y:H-201},end:{x:W-54,y:H-201},thickness:0.7,color:rgb(0.72,0.76,0.81)});
        let usedHeight=0;
        chunk.forEach((item,i)=>{
          const y=H-220-usedHeight;
          listPage.drawText(String(item.position),{x:58,y,size:8.8,font:normal});
          if(item.quantity)drawWrapped(listPage,normal,item.quantity,100,y,65,8.8,1,1);
          item.lines.forEach((line,lineIndex)=>{
            listPage.drawText(line,{x:180,y:y-lineIndex*11.5,size:9.2,font:normal});
          });
          usedHeight+=item.rowHeight;
          // Keine Trennlinie zwischen den einzelnen Materialpositionen.
        });
        listPage.drawLine({start:{x:54,y:52},end:{x:W-54,y:52},thickness:0.6,color:rgb(0.75,0.79,0.83)});
        listPage.drawText(`Materialliste · Seite ${pageNo} von ${materialAppendixChunks.length}`,{x:54,y:35,size:8,font:normal});
        listPage.drawText(`Tagelohnnachweis · ${shortDate(data.date)}`,{x:W-210,y:35,size:8,font:normal});
      });
    }
    if(data.signature&&data.signature.length>100){
      const sigPng=await pdf.embedPng(data.signature);
      page.drawImage(sigPng,{x:54,y:70,width:190,height:70,opacity:1});
    }
    const expectedPdfPages=1+materialAppendixPageCount;
    if(pdf.getPageCount()!==expectedPdfPages){
      throw new Error(`PDF unvollständig: Erwartet wurden ${expectedPdfPages} Seiten, erstellt wurden ${pdf.getPageCount()}.`);
    }
    const out=await pdf.save({useObjectStreams:false});
    if(fileHandle){
      const writable=await fileHandle.createWritable();
      await writable.write(new Blob([out],{type:'application/pdf'}));
      await writable.close();
    }else{
      const blob=new Blob([out],{type:'application/pdf'});
      const filename=pdfFilename(data);
      if(options.returnBlob){ return {blob,filename}; }
      if(options.shareToCustomer){
        const recipient=String(options.customerEmail||data.email||'').trim();
        if(!recipient)throw new Error('Keine Kunden-E-Mail-Adresse hinterlegt.');
        if(!navigator.share||!navigator.canShare)throw new Error('Das Teilen von PDF-Dateien wird von diesem Browser nicht unterstützt.');
        const file=new File([blob],filename,{type:'application/pdf'});
        if(!navigator.canShare({files:[file]}))throw new Error('Das Teilen von PDF-Dateien wird von diesem Gerät nicht unterstützt.');
        // Die fertige PDF wird direkt als Datei an das iPad-Teilen-Menü
        // übergeben. Kein Download-Zwischenschritt und kein Hinweis zum
        // manuellen Anhängen im Nachrichtentext.
        // Ausschließlich die PDF-Datei teilen; kein zusätzlicher Text-Anhang.
        await navigator.share({files:[file]});
        markCurrentTagelohnPdfCreated();
        return true;
      }
      if(options.preview){
        tagelohnPreviewBlob=blob;
        tagelohnPreviewFilename=filename;
        tagelohnPreviewPageCount=pdf.getPageCount();
        const pageCountLabel=$('tagelohnPdfPageCount');
        if(pageCountLabel){
          pageCountLabel.textContent=`PDF enthält ${tagelohnPreviewPageCount} ${tagelohnPreviewPageCount===1?'Seite':'Seiten'}`;
          pageCountLabel.style.display='inline-flex';
          pageCountLabel.style.padding='7px 11px';
          pageCountLabel.style.borderRadius='999px';
          pageCountLabel.style.background='#e7f5ec';
          pageCountLabel.style.color='#17643a';
          pageCountLabel.style.fontWeight='700';
        }
        const openFullButton=$('openTagelohnPdfFull');
        if(openFullButton)openFullButton.hidden=false;
        if(tagelohnPreviewUrl)URL.revokeObjectURL(tagelohnPreviewUrl);
        tagelohnPreviewUrl=URL.createObjectURL(blob);
        // Alle PDF-Seiten direkt in der Vorschau untereinander rendern.
        // So ist auch die zusätzliche Materialliste ohne separaten PDF-Tab sichtbar.
        await renderTagelohnPdfPages(blob);
        const name=$('tagelohnPdfFilename');
        if(name)name.textContent=filename;
        // Eine reine Vorschau gilt noch nicht als erstellte/gesicherte PDF.
        show('tagelohnPdfPreview');
        return true;
      }
      // Auf mobilen Browsern, insbesondere iOS/iPadOS, gibt es keinen universellen
      // 'Speichern unter'-Dialog für Web-Downloads. Der System-Teilen-Dialog bietet
      // dort die Möglichkeit, die PDF über 'In Dateien sichern' an einem frei
      // wählbaren Ort abzulegen.
      if(options.askLocation && navigator.share && navigator.canShare){
        const file=new File([blob],filename,{type:'application/pdf'});
        if(navigator.canShare({files:[file]})){
          await navigator.share({files:[file]});
          markCurrentTagelohnPdfCreated();
          return true;
        }
      }
      // Fallback für Browser ohne Speichern-/Teilen-Dialog.
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download=filename;a.style.display='none';document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    markCurrentTagelohnPdfCreated();
    return true;
  }catch(err){
    if(err?.name==='AbortError') return false;
    console.error(err);alert('PDF konnte nicht erstellt/gespeichert werden: '+err.message);return false;
  }finally{btn.disabled=false;btn.textContent='PDF erstellen'}
}


let reportSignatureCanvas, reportSignatureCtx, reportSignatureDown=false;
let reportSignatureReady=false;
function initReportSignature(){
  reportSignatureCanvas=$('reportSig');
  if(!reportSignatureCanvas)return;
  reportSignatureCtx=reportSignatureCanvas.getContext('2d');
  reportSignatureCtx.lineWidth=1;
  reportSignatureCtx.lineCap='round';
  reportSignatureCtx.lineJoin='round';
  const pos=e=>{
    const r=reportSignatureCanvas.getBoundingClientRect();
    return {x:(e.clientX-r.left)*reportSignatureCanvas.width/r.width,
            y:(e.clientY-r.top)*reportSignatureCanvas.height/r.height};
  };
  reportSignatureCanvas.onpointerdown=e=>{
    reportSignatureDown=true;
    reportSignatureCanvas.setPointerCapture?.(e.pointerId);
    const p=pos(e);reportSignatureCtx.beginPath();reportSignatureCtx.moveTo(p.x,p.y);
  };
  reportSignatureCanvas.onpointermove=e=>{
    if(!reportSignatureDown)return;
    const p=pos(e);reportSignatureCtx.lineTo(p.x,p.y);reportSignatureCtx.stroke();
  };
  reportSignatureCanvas.onpointerup=()=>reportSignatureDown=false;
  reportSignatureCanvas.onpointercancel=()=>reportSignatureDown=false;
}

function clearReportSignature(){if(reportSignatureCtx){reportSignatureCtx.clearRect(0,0,reportSignatureCanvas.width,reportSignatureCanvas.height)}reportSignatureReady=false}
function hasReportSignature(){if(!reportSignatureCtx)return false;const d=reportSignatureCtx.getImageData(0,0,reportSignatureCanvas.width,reportSignatureCanvas.height).data;for(let i=3;i<d.length;i+=4)if(d[i]>10)return true;return false}

let selectedReportCustomer=null, selectedReportProject=null;
function getSavedTagesberichte(){return JSON.parse(localStorage.getItem('tagesberichte')||'[]');}
function renderTagesberichtArchive(){
 const root=$('tagesberichtArchiveList'); if(!root)return;
 const saved=getSavedTagesberichte();
 root.innerHTML='';
 const groups=new Map();
 saved.forEach((r,i)=>{
   const customer=String(r.customer||'').trim();
   const project=String(r.project||'').trim();
   // Alte/ungültige Datensätze mit dem Platzhalter aus dem Auswahlfeld
   // dürfen nicht als eigener Kunde in der Übersicht erscheinen.
   if(!customer || /^[-–—]\s*Kunde auswählen\s*[-–—]$/i.test(customer)) return;
   const safeProject=project||'Ohne Bauvorhaben';
   if(!groups.has(customer))groups.set(customer,new Map());
   if(!groups.get(customer).has(safeProject))groups.get(customer).set(safeProject,[]);
   groups.get(customer).get(safeProject).push({r,i});
 });
 const heading=document.createElement('div'); heading.className='archiveHint';
 heading.textContent=selectedReportProject||selectedReportCustomer||'Kunden und Baustellen';
 root.append(heading);
 const back=document.createElement('button'); back.type='button'; back.className='secondary'; back.textContent=selectedReportProject?'‹ Bauvorhaben':selectedReportCustomer?'‹ Kunden':'';
 if(back.textContent){back.onclick=()=>{if(selectedReportProject)selectedReportProject=null;else selectedReportCustomer=null;renderTagesberichtArchive();};root.append(back);}
 if(!saved.length){root.insertAdjacentHTML('beforeend','<div class="panel emptyState"><div class="emptyIcon">▤</div><b>Noch keine Tagesberichte</b><small>Gespeicherte Tagesberichte erscheinen hier.</small></div>');return;}
 if(!selectedReportCustomer){
   [...groups.keys()].sort((a,b)=>a.localeCompare(b,'de')).forEach(name=>{
     const b=document.createElement('button');b.type='button';b.className='customerArchiveButton';b.innerHTML=`<span><strong>${esc(name)}</strong></span><b>›</b>`;
     b.onclick=()=>{selectedReportCustomer=name;selectedReportProject=null;renderTagesberichtArchive();};root.append(b);
   });return;
 }
 const projects=groups.get(selectedReportCustomer);
 if(!projects){selectedReportCustomer=null;renderTagesberichtArchive();return;}
 if(!selectedReportProject){
   [...projects.entries()].sort((a,b)=>a[0].localeCompare(b[0],'de')).forEach(([name,items])=>{
     const b=document.createElement('button');b.type='button';b.className='projectSelectButton';b.innerHTML=`<span class="projectSelectIcon">▣</span><span><strong>${esc(name)}</strong><small>${items.length} ${items.length===1?'Bericht':'Berichte'}</small></span><b>›</b>`;
     b.onclick=()=>{selectedReportProject=name;renderTagesberichtArchive();};root.append(b);
   });return;
 }
 const entries=projects.get(selectedReportProject)||[];
 entries.slice().sort((a,b)=>String(b.r.date||'').localeCompare(String(a.r.date||''))).forEach(({r,i})=>{
   const row=document.createElement('div');row.className='reportRow';
   const statusBadges=[
     r.signed?'<span class="reportStatus isSigned">✓ Unterschrieben</span>':'',
     r.pdfCreated?'<span class="reportStatus isPdfCreated">📄 PDF erstellt</span>':''
   ].filter(Boolean).join(' ');
   row.innerHTML=`<div class="reportMain"><strong>${esc(formatDate(r.date)||'Ohne Datum')}</strong>${statusBadges}</div><button type="button" class="openReport">Ansehen</button>`;
   row.querySelector('button').onclick=()=>showSavedTagesbericht(r);
   enableSwipeDelete(row,()=>{const list=getSavedTagesberichte();list.splice(i,1);localStorage.setItem('tagesberichte',JSON.stringify(list));renderTagesberichtArchive();});
   root.append(row);
 });
}
function showSavedTagesbericht(r){
  const saved={...r};
  saved.employees=Array.isArray(saved.employees)?saved.employees:[];
  saved.works=Array.isArray(saved.works)?saved.works:[];
  saved.materials=Array.isArray(saved.materials)?saved.materials:[];
  renderTagesberichtSummary(saved);
  window.currentSavedTagesbericht=saved;
  show('tagesberichtSummary');
}

function collectTagesbericht(){
  const customerId=$('reportCustomerSelect')?.value||'';
  const selectedCustomer=customers.find(c=>String(c.id)===String(customerId));
  const projectValue=$('reportProjectSelect')?.value||'';
  return {
    type:'tagesbericht',
    date:$('reportDate')?.value||today(),
    // Niemals den sichtbaren Platzhaltertext als Kundennamen übernehmen.
    customer:selectedCustomer?.name||'',
    project:projectValue,
    temperature:$('reportTemperature')?.textContent?.trim()||'—',
    precipitation:$('reportPrecipitation')?.textContent?.trim()||'—',
    wind:$('reportTemperature')?.closest('.weatherGrid')?.dataset?.wind||'',
    cloudiness:$('reportTemperature')?.closest('.weatherGrid')?.dataset?.cloudiness||'',
    employees:collectReportEmployees(),
    works:collectReportList('reportWorksEntries'),
    materials:collectReportList('reportMaterialsEntries'),
    signerName:$('reportSignerName')?.value?.trim()||'',
    signature:reportSignatureCanvas?.toDataURL('image/png')||''
  };
}
function renderTagesberichtSummary(d=collectTagesbericht()){
  const emp=d.employees.map(e=>`<div class="reportSummaryEmployee"><b>${esc(e.name||'—')}</b><span>Leistung: ${esc(e.service||'—')} · ${esc(e.role||'—')} · ${esc(e.start||'—')}–${esc(e.end||'—')} · ${e.pause?esc(String(e.pause))+' min Pause':'keine Pause'} · <strong>${(parseHoursValue(e.hours)).toFixed(2).replace('.',',')} Std.</strong></span></div>`).join('');
  const list=(arr)=>arr.length?`<ul class="reportSummaryList">${arr.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:'<div class="empty">Keine Angaben.</div>';
  $('reportSummaryContent').innerHTML=`
    <div class="reportSummaryGrid">
      <div><span>Datum</span><b>${esc(formatDate(d.date)||'—')}</b></div>
      <div><span>Kunde</span><b>${esc(d.customer||'—')}</b></div>
      <div class="wide"><span>Bauvorhaben</span><b>${esc(d.project||'—')}</b></div>
      <div><span>🌡️ Temperatur</span><b>${esc(d.temperature)}</b></div>
      <div><span>🌧️ Niederschlag</span><b>${esc(d.precipitation)}</b></div>
    </div>
    <div class="reportSummarySection"><h3>Mitarbeiter</h3>${emp||'<div class="empty">Keine Mitarbeiter eingetragen.</div>'}</div>
    <div class="reportSummarySection"><h3>Ausgeführte Arbeiten</h3>${list(d.works)}</div>
    <div class="reportSummarySection"><h3>Material / Sonstige Leistung</h3>${list(d.materials)}</div>`;
}
async function saveTagesberichtAndPdf(requireSignature=false){
  const signed=hasReportSignature();
  if(requireSignature&&!signed){alert('Bitte unterschreiben oder ohne Unterschrift speichern.');return;}
  const data=collectTagesbericht();
  if(!data.customer){alert('Bitte zuerst einen Kunden auswählen.');return;}
  if(!data.project){alert('Bitte zuerst ein Bauvorhaben auswählen.');return;}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(data.date||''))){alert('Bitte ein gültiges Berichtsdatum auswählen.');return;}
  const reportsSaved=JSON.parse(localStorage.getItem('tagesberichte')||'[]');
  const savedEntry={...data,signed,signedAt:signed?new Date().toISOString():null,pdfCreated:false,pdfCreatedAt:null};
  reportsSaved.unshift(savedEntry);
  localStorage.setItem('tagesberichte',JSON.stringify(reportsSaved));
  const ok=await createTagesberichtPdf(data);
  if(ok){
    // PDF-Status am gerade gespeicherten Bericht dauerhaft hinterlegen.
    const currentReports=JSON.parse(localStorage.getItem('tagesberichte')||'[]');
    const match=currentReports.findIndex(r=>r===savedEntry);
    // JSON-Lesen erzeugt neue Objekte; der neue Eintrag steht an erster Stelle.
    const targetIndex=match>=0?match:currentReports.findIndex(r=>
      r.date===savedEntry.date &&
      r.customer===savedEntry.customer &&
      r.project===savedEntry.project &&
      r.pdfCreated!==true
    );
    if(targetIndex>=0){
      currentReports[targetIndex].pdfCreated=true;
      currentReports[targetIndex].pdfCreatedAt=new Date().toISOString();
      localStorage.setItem('tagesberichte',JSON.stringify(currentReports));
    }
    alert(signed?'Bericht gespeichert und PDF erstellt.':'Bericht ohne Unterschrift gespeichert und PDF erstellt.');
  }
  renderTagesberichtArchive?.();
}
function tagesberichtPdfFilename(data){
  const customer=cleanFilenamePart(data.customer)||'Kunde';
  const project=cleanFilenamePart(data.project)||'Bauvorhaben';
  // Das Datum kommt ausschließlich aus dem Tagesbericht (YYYY-MM-DD),
  // nicht aus dem heutigen Systemdatum oder dem Zeitpunkt des Speicherns.
  const m=String(data.date||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const reportDate=m?`${m[3]}.${m[2]}.${m[1]}`:'Ohne-Datum';
  return `${customer} - Tb ${reportDate} - ${project}.pdf`;
}
let tagesberichtPdfShareInProgress=false;
async function createTagesberichtPdf(data){
  if(tagesberichtPdfShareInProgress){alert('Der PDF-Speichervorgang läuft bereits. Bitte kurz warten.');return false;}
  tagesberichtPdfShareInProgress=true;
  if(!window.PDFLib){tagesberichtPdfShareInProgress=false;alert('PDF-Bibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen.');return false}
  const {PDFDocument,StandardFonts,rgb}=PDFLib;
  let fileHandle=null;
  try{
    if('showSaveFilePicker' in window){
      fileHandle=await window.showSaveFilePicker({
        suggestedName:tagesberichtPdfFilename(data),
        types:[{description:'PDF-Datei',accept:{'application/pdf':['.pdf']}}]
      });
    }
    const bytes=await fetch('TagesberichtTemplate.pdf',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Tagesbericht-Vorlage nicht gefunden');return r.arrayBuffer()});
    const pdf=await PDFDocument.load(bytes);
    const page=pdf.getPages()[0];
    const normal=await pdf.embedFont(StandardFonts.Helvetica);
    const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
    const white=rgb(1,1,1);
    const cover=(x,y,w,h)=>page.drawRectangle({x,y,width:w,height:h,color:white});
    const text=(value,x,y,size=9,font=normal,maxWidth=null)=>{
      const v=String(value??'').trim(); if(!v)return;
      if(maxWidth){const fitted=fitText(font,v,maxWidth,size,6.5);page.drawText(v,{x,y,size:fitted,font});}
      else page.drawText(v,{x,y,size,font});
    };
    const wrap=(value,x,y,w,size=8.1,maxLines=2)=>drawWrapped(page,normal,String(value||''),x,y,w,size,1,maxLines);

    // Koordinaten exakt an der vom Nutzer gelieferten Muster-PDF ausgerichtet.
    // PDF-Seite: 668.54 × 946.07 pt; PDF-Lib-Koordinaten haben den Ursprung unten links.
    // Bauvorhaben: rechts neben dem gedruckten Label im vorgesehenen Feld.
    text(data.project,199.2,651.4,9.5,bold,405);

    // Datum direkt unter der Überschrift zentriert ergänzen.
    const dateText=`${formatDate(data.date)}`;
    const dateSize=8.5;
    const dateWidth=normal.widthOfTextAtSize(dateText,dateSize);
    text(dateText,(page.getWidth()-dateWidth)/2,838, dateSize,normal);

    // Temperatur und Regenmenge linksbündig auf derselben Wertposition.
    text(data.temperature,167.3,615.0,9.2,normal,145);
    text(data.wind||'—',427.4,615.0,9.2,normal,145);
    text(data.precipitation,167.3,587.2,9.2,normal,150);
    text(data.cloudiness||'—',427.4,587.2,9.2,normal,145);

    // Die Vorlage hat eine gemeinsame Mitarbeiter-Spalte für Name und Funktion.
    // Deshalb weder die vorhandene Kopfzeile überdecken noch eine zusätzliche Trennlinie zeichnen.
    const rowY=519.5, rowStep=19.7;
    data.employees.slice(0,7).forEach((e,i)=>{
      const y=rowY-i*rowStep;
      text(e.name||'',63.6,y,8.2,normal,103);
      text(e.role||'',172.3,y,8.2,normal,87);
      text(e.start||'',271.4,y,8.2,normal,55);
      text(e.end||'',361.9,y,8.2,normal,55);
      if(Number(e.pause)) text(`${e.pause}m`,442.1,y,8.2,normal,45);
      const hours=(Number(e.hours)||0);
      if(hours>0){
        const totalMinutes=Math.round(hours*60);
        const h=Math.floor(totalMinutes/60), m=totalMinutes%60;
        text(`${h}h ${m}m`,525.8,y,8.2,normal,65);
      }
    });

    // Arbeiten links und Material rechts innerhalb der jeweiligen Spalten.
    data.works.slice(0,12).forEach((v,i)=>wrap(`• ${v}`,55.5,340.0-i*12.8,350,8.1,3));

    // Materialspalte: keine verkleinerte Schrift und kein Überlaufen.
    // Lange Bezeichnungen werden innerhalb der vorhandenen Spalte umgebrochen.
    // Reicht die Höhe nicht, wandern die restlichen Positionen auf eine
    // vollbreite Fortsetzungsseite – analog zur Materialliste beim Tagelohn.
    const materialRows=Array.isArray(data.materials)?data.materials:[];
    const parseReportMaterial=(entry)=>{
      const raw=String(entry??'').trim();
      const match=raw.match(/^(.*?)\s*[–—-]\s*(\d+(?:[.,]\d+)?)\s*([\p{L}]+)?\s*$/u);
      return {material:match?match[1].trim():raw,quantity:match?`${match[2].replace('.',',')}${match[3]?' '+match[3]:''}`:''};
    };
    const wrapReportText=(font,value,maxWidth,size)=>{
      const words=String(value||'').split(/\s+/).filter(Boolean);
      const lines=[];let line='';
      for(const word of words){
        const candidate=line?`${line} ${word}`:word;
        if(font.widthOfTextAtSize(candidate,size)<=maxWidth)line=candidate;
        else{
          if(line)lines.push(line);
          // Auch ein einzelnes überlanges Wort wird nicht über den Rand gezeichnet.
          let part='';
          for(const char of word){
            const next=part+char;
            if(part&&font.widthOfTextAtSize(next,size)>maxWidth){lines.push(part);part=char;}else part=next;
          }
          line=part;
        }
      }
      if(line)lines.push(line);
      return lines.length?lines:[''];
    };
    const textOnPage=(target,value,x,y,maxWidth,size,font)=>{const v=String(value??'').trim();if(!v)return;const fitted=fitText(font,v,maxWidth,size,6.2);target.drawText(v,{x,y,size:fitted,font});};
    let reportSignaturePage=page;
    const parsedMaterials=materialRows.map((entry,index)=>{
      const parsed=parseReportMaterial(entry);
      return {...parsed,position:index+1,lines:wrapReportText(normal,parsed.material,112,8.2)};
    });
    const mainMaterialCapacity=119;
    let mainUsed=0,mainMaterials=[],appendixMaterials=[];
    parsedMaterials.forEach(item=>{
      const rowHeight=Math.max(12,item.lines.length*10.4+2.5);
      if(appendixMaterials.length||mainUsed+rowHeight>mainMaterialCapacity){
        appendixMaterials.push({...item,rowHeight});
      }else{
        mainMaterials.push({...item,rowHeight});mainUsed+=rowHeight;
      }
    });
    let mainY=340;
    mainMaterials.forEach(item=>{
      text(item.quantity,435,mainY,8.2,normal,43);
      item.lines.forEach((line,lineIndex)=>{
        page.drawText(line,{x:480,y:mainY-lineIndex*10.4,size:8.2,font:normal});
      });
      mainY-=item.rowHeight;
    });
    if(appendixMaterials.length){
      const logoBytes=await fetch('dahlmann-erdbau-logo.jpg',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Firmenlogo für Materialliste nicht gefunden');return r.arrayBuffer()});
      const logo=await pdf.embedJpg(logoBytes);
      const appendixCapacity=570;
      const chunks=[];let chunk=[],used=0;
      appendixMaterials.forEach(item=>{
        const lines=wrapReportText(normal,item.material,page.getWidth()-220,9.2);
        const rowHeight=Math.max(18,lines.length*11.5+5);
        if(chunk.length&&used+rowHeight>appendixCapacity){chunks.push(chunk);chunk=[];used=0;}
        chunk.push({...item,lines,rowHeight});used+=rowHeight;
      });
      if(chunk.length)chunks.push(chunk);
      chunks.forEach((items,pageIndex)=>{
        const continuation=pdf.addPage([page.getWidth(),page.getHeight()]);
        reportSignaturePage=continuation;
        const pageW=continuation.getWidth(),pageH=continuation.getHeight();
        continuation.drawText('Material / Sonstige Leistung – Fortsetzung',{x:55,y:pageH-72,size:18,font:bold});
        continuation.drawImage(logo,{x:pageW-180,y:pageH-145,width:112,height:81});
        continuation.drawText(`${data.customer||'Tagesbericht'} · ${formatDate(data.date)}`,{x:55,y:pageH-105,size:10,font:normal});
        if(data.project)textOnPage(continuation,`Bauvorhaben: ${data.project}`,55,pageH-125,pageW-250,9.5,normal);
        continuation.drawLine({start:{x:55,y:pageH-150},end:{x:pageW-55,y:pageH-150},thickness:0.8,color:rgb(0.75,0.79,0.83)});
        continuation.drawText('Pos.',{x:58,y:pageH-174,size:9.5,font:bold});
        continuation.drawText('Menge',{x:105,y:pageH-174,size:9.5,font:bold});
        continuation.drawText('Material / Bezeichnung',{x:185,y:pageH-174,size:9.5,font:bold});
        continuation.drawLine({start:{x:55,y:pageH-182},end:{x:pageW-55,y:pageH-182},thickness:0.7,color:rgb(0.75,0.79,0.83)});
        let usedHeight=0;
        items.forEach(item=>{
          const y=pageH-202-usedHeight;
          continuation.drawText(String(item.position),{x:58,y,size:9.2,font:normal});
          if(item.quantity)textOnPage(continuation,item.quantity,105,y,65,9.2,normal);
          item.lines.forEach((line,lineIndex)=>continuation.drawText(line,{x:185,y:y-lineIndex*11.5,size:9.2,font:normal}));
          usedHeight+=item.rowHeight;
          // Keine Trennlinien zwischen den Materialpositionen.
        });
        continuation.drawText(`Material / Sonstige Leistung · Fortsetzung ${pageIndex+1} von ${chunks.length}`,{x:55,y:35,size:8,font:normal});
      });
    }
    if(data.signature&&data.signature.length>100){
      const sig=await pdf.embedPng(data.signature);
      reportSignaturePage.drawImage(sig,{x:64,y:101,width:180,height:62,opacity:1});
    }
    if(data.signerName){
      const signPage=reportSignaturePage;
      const label=`${data.signerName}`;
      const fitted=fitText(normal,label,150,8.5,6.5);
      signPage.drawText(label,{x:250,y:58,size:fitted,font:normal});
    }

    const out=await pdf.save({useObjectStreams:false});
    const blob=new Blob([out],{type:'application/pdf'}), filename=tagesberichtPdfFilename(data);
    if(fileHandle){
      const writable=await fileHandle.createWritable();
      await writable.write(blob); await writable.close();
    }else if(navigator.share&&navigator.canShare){
      const file=new File([blob],filename,{type:'application/pdf'});
      if(navigator.canShare({files:[file]})){await navigator.share({files:[file]});return true}
    }else{
      const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;a.style.display='none';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    return true;
  }catch(err){
    if(err?.name==='AbortError') return false;
    console.error(err);alert('Tagesbericht-PDF konnte nicht erstellt/gespeichert werden: '+err.message);return false;
  }finally{
    tagesberichtPdfShareInProgress=false;
  }
}

$('new').onclick=$('new2').onclick=startNewTagelohn;
$('openTagelohn').onclick=()=>{renderTagelohnHome();show('tagelohnHome')};
$('openManagementGlobal').onclick=()=>show('managementHome');
$('manageEmployeesGlobal').onclick=openEmployees;
$('manageTagelohnServicesGlobal').onclick=openServices; $('manageReportServicesGlobal').onclick=openReportServices;
$('manageCustomersGlobal').onclick=openCustomers;
$('manageMaterialsGlobal').onclick=()=>{renderMaterialManager();show('materialManager')};
$('homeFromMaterials').onclick=()=>show('managementHome');
$('addMaterialCategory').onclick=addMaterialCategory;
$('addMaterial').onclick=addMaterialToCatalog;
$('materialManagerCategory')?.addEventListener('change',renderMaterialManagerList);
$('backToStartFromManagement').onclick=()=>show('home');
$('openTagesbericht').onclick=()=>{navigationHistory=[];initTagesbericht();show('tagesbericht');navigationHistory=[]};
$('reportNext')?.addEventListener('click',()=>{initTagesberichtEmployees();show('tagesberichtEmployees')});
$('reportAddEmployee')?.addEventListener('click',()=>addReportEmployee());
function continueTagesberichtEmployees(){
  const entries=collectReportEmployees();
  if(!entries.length){ alert('Bitte mindestens einen Mitarbeiter auswählen.'); return; }
  const incomplete=entries.some(e=>!e.name||!e.role||!(e.hours>0)||((e.start&&!e.end)||(!e.start&&e.end)));
  if(incomplete){ alert('Bitte Mitarbeiter, Funktion und Stunden vollständig eintragen. Arbeitsbeginn und Arbeitsende müssen zusammen angegeben werden.'); return; }
  reportEmployeeEntries=entries;
  initTagesberichtWorks();
  show('tagesberichtWorks',{replaceHistory:false});
}
$('reportEmployeeNext')?.addEventListener('click',continueTagesberichtEmployees);
$('reportAddWork')?.addEventListener('click',()=>addReportListEntry('reportWorksEntries'));
$('reportAddMaterial')?.addEventListener('click',openMaterialPicker);
$('reportWorksNext')?.addEventListener('click',()=>{const modal=$('reportSignatureModal');modal?.classList.remove('open');modal?.setAttribute('aria-hidden','true');renderTagesberichtSummary();clearReportSignature();$('reportSignerName').value='';show('tagesberichtSummary',{replaceHistory:false})});
$('reportSummaryBack')?.addEventListener('click',()=>show('tagesberichtWorks',{replaceHistory:false}));
$('clearReportSig')?.addEventListener('click',clearReportSignature);
$('saveReportAndPdf')?.addEventListener('click',async()=>{await saveTagesberichtAndPdf(true);});
$('openReportSignature')?.addEventListener('click',()=>{const m=$('reportSignatureModal');if(!m)return;m.classList.add('open');m.setAttribute('aria-hidden','false');m.style.display='flex';});
$('closeReportSignature')?.addEventListener('click',()=>{const m=$('reportSignatureModal');if(!m)return;m.classList.remove('open');m.setAttribute('aria-hidden','true');m.style.display='none';});
$('saveReportUnsigned')?.addEventListener('click',()=>saveTagesberichtAndPdf(false));
$('backToStartFromTagelohn')?.addEventListener('click',()=>show('home'));
$('backToStartFromTagesbericht')?.addEventListener('click',()=>show('home'));
initTagesbericht();
initReportSignature();
$('addEmp').onclick=()=>addEmp();$('addWork').onclick=()=>item('works');$('addMat').onclick=()=>openTagelohnMaterialPopup();
$('homeBtn').onclick=()=>{if(archiveSelectedProject){archiveSelectedProject=null;reportSelectionMode=false;selectedReportIndexes.clear();render();return;}if(archiveSelectedContractor){archiveSelectedContractor=null;render();return;}show('tagelohnHome')};$('homeFromCustomers').onclick=()=>show(customersReturnScreen);
$('manageCustomers').onclick=openCustomers;$('addCustomer').onclick=addCustomer;$('contractorSelect').onchange=customerChanged;$('projectSelect').onchange=projectChanged;
$('customersBtn')?.addEventListener('click',openCustomers);
$('employeesBtn')?.addEventListener('click',openEmployees);$('homeFromServices').onclick=()=>show('managementHome');$('addService').onclick=addService; $('homeFromReportServices').onclick=()=>show('managementHome'); $('addReportService').onclick=addReportService;$('homeFromEmployees').onclick=()=>show('managementHome');$('addEmployee').onclick=addEmployee;
$('save').onclick=()=>{reports.unshift(collect());save();render();show('archive')};$('pdf').onclick=()=>createPdf({askLocation:true,saveReport:true});
$('date').addEventListener('change',syncDateDisplay);
syncDateDisplay();
persistCustomers();persistServices();persistEmployees();renderCustomerSelect('');save();

c.onpointerdown=e=>{down=true;ctx.beginPath();let p=pos(e);ctx.moveTo(p.x,p.y)};c.onpointermove=e=>{if(!down)return;let p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke()};window.onpointerup=()=>down=false;
function pos(e){let r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height}}
$('clear').onclick=()=>{clearSignature();updateSignatureStatus()};
$('saveSignature').onclick=()=>{
  if(!hasSignature()){
    alert('Bitte zuerst unterschreiben oder abbrechen.');
    return;
  }
  const signatureData=$('sig').toDataURL('image/png');
  if(editingReportIndex!==null && reports[editingReportIndex]){
    const current=collect();
    current.signature=signatureData;
    current.signed=true;
    current.signedAt=new Date().toISOString();
    reports[editingReportIndex]={...reports[editingReportIndex],...current};
    tagelohnReadOnly=true;
    save();
    render();
  }
  renderSummary();
  show('summaryScreen',{replaceHistory:true});
  updateTagelohnSummarySignatureStatus();
};


function updateTagelohnSummarySignatureStatus(){
  const status=$('tagelohnSignatureStatus');
  const editingExisting = Number.isInteger(editingReportIndex)
    && editingReportIndex >= 0 && !!reports[editingReportIndex];
  const savedReport = editingExisting ? reports[editingReportIndex] : null;

  // Beim Öffnen eines gespeicherten Nachweises zählt dessen gespeicherter
  // Signaturstatus sofort – das Bild der Unterschrift wird separat geladen.
  const signed = hasSignature();
  if(status){
    status.textContent=signed?'✓ Unterschrift vorhanden':'✕ Noch nicht unterschrieben';
    status.classList.toggle('signed',signed);
    status.classList.toggle('unsigned',!signed);
    Object.assign(status.style,{
      display:'flex',alignItems:'center',justifyContent:'center',
      textAlign:'center',boxSizing:'border-box',width:'100%',
      minHeight:'58px',padding:'13px 16px',borderRadius:'15px',
      border:'1.5px solid '+(signed?'#bfe2ca':'#f2c6c6'),
      background:signed?'#eaf6ee':'#fff0f0',
      color:signed?'#267344':'#b42318',
      fontSize:'17px',fontWeight:'650'
    });
  }
  const signButton=$('signNow');
  if(signButton)signButton.style.display=signed?'none':'';
  const editButton=$('backToEditorFromSummary');
  if(editButton)editButton.style.display='';
  const saveButton=$('saveTagelohnFromSummary');
  if(saveButton){
    saveButton.style.display='';
    saveButton.textContent=editingExisting?'Änderungen speichern':'Dokument speichern';
  }
}

// Schrittweiser Tagelohn-Ablauf wie beim Tagesbericht.
var tagelohnWizardStep=1;
function renderTagelohnWizard(){
  const dateField=$('date');
  if(dateField&&!dateField.value){dateField.value=today();syncDateDisplay();}
  const editor=$('editor');
  if(!editor)return;
  [1,2,3,4].forEach(n=>{
    const panel=$('tagelohnStep'+n);
    if(panel)panel.classList.toggle('tagelohnStepHidden',n!==tagelohnWizardStep);
  });
  const material=$('tagelohnStep3Material');
  if(material)material.classList.toggle('tagelohnStepHidden',tagelohnWizardStep!==3);
  const indicator=$('tagelohnStepIndicator');
  if(indicator)indicator.textContent=tagelohnWizardStep===1?'Schritt 1 von 3 · Kunde und Baustelle':tagelohnWizardStep===2?'Schritt 2 von 3 · Mitarbeiter':'Schritt 3 von 3 · Arbeiten';
  const back=$('tagelohnStepBack'),next=$('tagelohnStepNext');
  if(back)back.style.visibility=tagelohnWizardStep===1?'hidden':'visible';
  if(next)next.textContent=tagelohnWizardStep===3?'Zusammenfassung anzeigen':'Weiter ›';
  if(next)next.style.display='inline-flex';
  const save=$('save');if(save)save.style.display='none';
}
$('tagelohnStepNext')?.addEventListener('click',()=>{
  if(tagelohnWizardStep===1){
    if(!$('contractorSelect').value){alert('Bitte zuerst einen Kunden auswählen.');return;}
    if(!$('projectSelect').value&&!$('project').value.trim()){alert('Bitte zuerst eine Baustelle auswählen oder eingeben.');return;}
    tagelohnWizardStep=2;renderTagelohnWizard();window.scrollTo(0,0);return;
  }
  if(tagelohnWizardStep===2){
    const entries=[...document.querySelectorAll('#employees .employee')];
    if(!entries.length){alert('Bitte mindestens einen Mitarbeiter hinzufügen.');return;}
    tagelohnWizardStep=3;renderTagelohnWizard();window.scrollTo(0,0);return;
  }
  renderSummary();
  show('summaryScreen');
  updateTagelohnSummarySignatureStatus();
});
$('tagelohnStepBack')?.addEventListener('click',()=>{
  if(tagelohnWizardStep>1){tagelohnWizardStep--;renderTagelohnWizard();window.scrollTo(0,0);}
  else goBackOneStep();
});
$('review').onclick=()=>{renderSummary();show('summaryScreen');updateTagelohnSummarySignatureStatus();};
$('backToEditorFromSummary').onclick=()=>{
  tagelohnReadOnly=false;
  tagelohnWizardStep=1;renderTagelohnWizard();show('editor');
};
renderTagelohnWizard();show('home',{replaceHistory:true});
restoreTagelohnDb();

$('tagelohnReviewDetails')?.addEventListener('click',()=>{$('summaryContent')?.scrollIntoView({behavior:'smooth',block:'start'});});
$('signNow').onclick=()=>{show('signatureScreen');updateSignatureStatus()};
$('backToSummary').onclick=()=>{renderSummary();show('summaryScreen');updateTagelohnSummarySignatureStatus()};
$('cancelSignature').onclick=()=>{renderSummary();show('summaryScreen');updateTagelohnSummarySignatureStatus()};

async function createTagelohnPdfFromSummary(){
 const btn=$('saveWithoutSignature');
 if(btn){btn.disabled=true;btn.textContent='PDF wird erstellt…';}
 try{
   const current=collect();
   syncCustomerEmail(current);
   current.signed=hasSignature();
   current.signedAt=current.signed?(new Date().toISOString()):null;
   if(editingReportIndex!==null&&reports[editingReportIndex])reports[editingReportIndex]={...reports[editingReportIndex],...current};
   else{reports.unshift(current);editingReportIndex=0;}
   save();render();
   await createPdf({preview:true,saveReport:false});
   updateTagelohnSummarySignatureStatus();
 }catch(err){
   console.error(err);
   alert('Die PDF konnte nicht erstellt werden: '+err.message);
 }finally{
   if(btn){btn.disabled=false;btn.textContent='PDF Vorschau';}
 }
}
$('saveWithoutSignature').onclick=createTagelohnPdfFromSummary;
$('backFromTagelohnPdfPreview')?.addEventListener('click',()=>{
  renderSummary();
  show('summaryScreen');
  updateTagelohnSummarySignatureStatus();
});
$('shareTagelohnPdf')?.addEventListener('click',async()=>{
  if(!tagelohnPreviewBlob)return;
  const btn=$('shareTagelohnPdf');
  btn.disabled=true;
  try{
    const file=new File([tagelohnPreviewBlob],tagelohnPreviewFilename||'Tagelohnnachweis.pdf',{type:'application/pdf'});
    if(navigator.share && (!navigator.canShare || navigator.canShare({files:[file]}))){
      await navigator.share({files:[file]});
    }else{
      const a=document.createElement('a');
      const url=URL.createObjectURL(tagelohnPreviewBlob);
      a.href=url;a.download=tagelohnPreviewFilename||'Tagelohnnachweis.pdf';
      a.style.display='none';document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    if(editingReportIndex!==null && reports[editingReportIndex]){
      reports[editingReportIndex]={...reports[editingReportIndex],pdfCreated:true,pdfCreatedAt:new Date().toISOString()};
      save();
      render();
    }
  }catch(err){
    if(err?.name!=='AbortError'){console.error(err);alert('PDF konnte nicht geteilt werden: '+err.message);}
  }finally{btn.disabled=false;}
});


window.addEventListener('DOMContentLoaded',()=>{const nav=document.querySelector('nav');if(nav)nav.style.display=document.getElementById('home')?.classList.contains('active')?'none':'flex';document.body.classList.toggle('home-screen',document.getElementById('home')?.classList.contains('active'));
  const tagelohnIds=['tagelohnHome','archive','customers','services','employeeManager','reportServices','editor','summaryScreen','signatureScreen'];
  document.body.classList.toggle('tagelohn-clean', tagelohnIds.some(id=>document.getElementById(id)?.classList.contains('active')));
});





/* Einheitliche Auswahl-Popups für alle Dropdown-Felder der App */
(function installUniversalSelectPopups(){
  if(window.__universalSelectPopupsInstalled) return;
  window.__universalSelectPopupsInstalled = true;
  let activeSelect = null;
  let overlay = null;

  function ensurePicker(){
    if(overlay) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'universalSelectOverlay';
    overlay.innerHTML = `
      <section class="universalSelectDialog" role="dialog" aria-modal="true" aria-labelledby="universalSelectTitle">
        <button type="button" class="universalSelectClose" aria-label="Schließen">×</button>
        <div class="universalSelectEyebrow">Auswahl</div>
        <h2 id="universalSelectTitle">Bitte auswählen</h2>
        <input class="universalSelectSearch" type="search" placeholder="Suchen…" aria-label="Auswahl durchsuchen">
        <div class="universalSelectTimeEntry" hidden><label for="universalSelectTimeInput">Uhrzeit frei eingeben</label><div class="universalSelectTimeRow"><input id="universalSelectTimeInput" type="text" inputmode="none" autocomplete="off" placeholder="Uhrzeit eingeben" readonly aria-label="Eingegebene Uhrzeit"><button type="button" class="universalSelectTimeApply">Übernehmen</button></div><div class="universalSelectNumpad" role="group" aria-label="Ziffernblock"><button type="button" data-key="1">1</button><button type="button" data-key="2">2</button><button type="button" data-key="3">3</button><button type="button" data-key="4">4</button><button type="button" data-key="5">5</button><button type="button" data-key="6">6</button><button type="button" data-key="7">7</button><button type="button" data-key="8">8</button><button type="button" data-key="9">9</button><button type="button" class="numpadUtility" data-key="clear">C</button><button type="button" data-key="0">0</button><button type="button" class="numpadUtility" data-key="backspace" aria-label="Letzte Ziffer löschen">⌫</button></div><small>Beispiele: 7 = 07:00 · 715 = 07:15 · 14:30 = 14:30</small></div>
        <div class="universalSelectOptions" role="listbox"></div>
        <div class="universalSelectFooter"><button type="button" class="universalSelectCancel">Abbrechen</button></div>
      </section>`;
    document.body.append(overlay);
    const close = () => { overlay.classList.remove('open'); activeSelect = null; };
    overlay.querySelector('.universalSelectClose').addEventListener('click', close);
    overlay.querySelector('.universalSelectCancel').addEventListener('click', close);
    overlay.querySelector('.universalSelectSearch').addEventListener('input', e => {
      const q = e.target.value.trim().toLocaleLowerCase('de');
      overlay.querySelectorAll('.universalSelectOption').forEach(b => {
        b.hidden = !b.dataset.search.includes(q);
      });
    });
    const keypadInput = overlay.querySelector('#universalSelectTimeInput');
    overlay.querySelector('.universalSelectNumpad').addEventListener('click', e => {
      const key = e.target.closest('button[data-key]')?.dataset.key;
      if(!key) return;
      if(key === 'clear') keypadInput.value = '';
      else if(key === 'backspace') keypadInput.value = keypadInput.value.slice(0,-1);
      else if(key === ':' && !keypadInput.value.includes(':') && keypadInput.value.length) keypadInput.value += ':';
      else if(/^\d$/.test(key) && keypadInput.value.length < 5) keypadInput.value += key;
      keypadInput.dispatchEvent(new Event('input',{bubbles:true}));
    });
    document.addEventListener('keydown', e => {
      if(e.key === 'Escape' && overlay.classList.contains('open')) close();
    });
    return overlay;
  }

  function selectTitle(select){
    const explicit = select.getAttribute('aria-label');
    if(explicit) return explicit.replace(/\s+(auswählen|wählen)$/i,'');
    const label = select.closest('label');
    if(label){
      const clone = label.cloneNode(true);
      clone.querySelectorAll('select,input,textarea').forEach(el=>el.remove());
      const value = clone.textContent.trim();
      if(value) return value;
    }
    return 'Bitte auswählen';
  }

  function openPicker(select){
    if(!select || select.disabled) return;
    const modal = ensurePicker();
    activeSelect = select;
    const title = selectTitle(select);
    modal.querySelector('#universalSelectTitle').textContent = title;
    const list = modal.querySelector('.universalSelectOptions');
    const search = modal.querySelector('.universalSelectSearch');
    list.innerHTML = '';
    const isTime = select.classList.contains('timeSelect') || /^wizardEmployee(Start|End)$/.test(select.id);
    // Bei Uhrzeitfeldern ausschließlich die freie Zifferneingabe anzeigen – keine Preset-Zeiten.
    const options = isTime ? [] : Array.from(select.options).filter(o => !o.disabled && String(o.value).trim() !== '');
    const timeEntry = modal.querySelector('.universalSelectTimeEntry');
    list.hidden = isTime;
    const timeInput = modal.querySelector('#universalSelectTimeInput');
    const timeApply = modal.querySelector('.universalSelectTimeApply');
    timeEntry.hidden = !isTime;
    search.hidden = isTime || options.length < 9;
    search.value = '';
    timeInput.value = '';
    const applyTime = () => {
      const raw = timeInput.value.trim();
      const digits = raw.replace(/\D/g,'');
      let h, m;
      if(raw.includes(':')) { const parts=raw.split(':'); h=Number(parts[0]); m=Number(parts[1]||0); }
      else if(digits.length===1 || digits.length===2) { h=Number(digits); m=0; }
      else if(digits.length===3) { h=Number(digits.slice(0,1)); m=Number(digits.slice(1)); }
      else if(digits.length===4) { h=Number(digits.slice(0,2)); m=Number(digits.slice(2)); }
      else { alert('Bitte eine Uhrzeit eingeben, z. B. 7 oder 715.'); timeInput.focus(); return; }
      if(!Number.isInteger(h)||!Number.isInteger(m)||h<0||h>23||m<0||m>59){alert('Bitte eine gültige Uhrzeit zwischen 00:00 und 23:59 eingeben.');timeInput.focus();return;}
      const value=String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
      const current=activeSelect;
      if(!current)return;
      let option=Array.from(current.options).find(o=>o.value===value);
      if(!option){option=document.createElement('option');option.value=value;option.textContent=value;current.append(option);}
      current.value=value;
      current.dispatchEvent(new Event('input',{bubbles:true}));
      current.dispatchEvent(new Event('change',{bubbles:true}));
      modal.classList.remove('open');activeSelect=null;
    };
    timeApply.onclick=applyTime;
    timeInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();applyTime();}};
    options.forEach(option => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'universalSelectOption' + (option.value === select.value ? ' selected' : '');
      button.setAttribute('role','option');
      button.setAttribute('aria-selected', option.value === select.value ? 'true' : 'false');
      button.dataset.search = (option.textContent || '').toLocaleLowerCase('de');
      button.innerHTML = `<span class="universalSelectOptionText"></span><span class="universalSelectCheck" aria-hidden="true">✓</span>`;
      button.querySelector('.universalSelectOptionText').textContent = option.textContent.trim();
      button.addEventListener('click', () => {
        if(!activeSelect) return;
        activeSelect.value = option.value;
        activeSelect.dispatchEvent(new Event('input',{bubbles:true}));
        activeSelect.dispatchEvent(new Event('change',{bubbles:true}));
        modal.classList.remove('open');
        activeSelect = null;
      });
      list.append(button);
    });
    if(!isTime && !options.length){
      const empty = document.createElement('p');
      empty.className = 'universalSelectEmpty';
      empty.textContent = 'Keine Auswahlmöglichkeiten vorhanden.';
      list.append(empty);
    }
    modal.classList.add('open');
    if(isTime) timeInput.blur(); else if(!search.hidden) setTimeout(()=>search.focus(),50);
  }

  // Capture before the browser opens its platform-specific native select menu.
  document.addEventListener('pointerdown', e => {
    const select = e.target.closest && e.target.closest('select');
    if(!select || select.closest('.universalSelectDialog')) return;
    e.preventDefault();
    e.stopPropagation();
    openPicker(select);
  }, true);
  document.addEventListener('click', e => {
    const select = e.target.closest && e.target.closest('select');
    if(!select || select.closest('.universalSelectDialog')) return;
    e.preventDefault();
    e.stopPropagation();
    if(!overlay || !overlay.classList.contains('open')) openPicker(select);
  }, true);
})();
