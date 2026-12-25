package com.assistant.memoire.fmtest.c8;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.SystemClock;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import com.assistant.memoire.MainActivity;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class FmAmSQLiteSafTest {
 private static final String ID="com.assistant.memoire.fmtest.c8";
 private static final String PW="FICTIF-AM-SAF-C9-phrase-123";
 private static final String NOTE="FM-AM-C9 REMARQUE FICTIVE";
 private static final String STATUS="document.querySelector('#am-backup-status')?.textContent||''";
 private static String eval(ActivityScenario<MainActivity> s,String js)throws Exception {
  AtomicReference<String> value=new AtomicReference<>();CountDownLatch done=new CountDownLatch(1);
  s.onActivity(a->{if(a.getBridge()==null||a.getBridge().getWebView()==null){value.set("null");done.countDown();return;}a.getBridge().getWebView().evaluateJavascript(js,v->{value.set(v);done.countDown();});});
  assertTrue("Délai WebView JS",done.await(12,TimeUnit.SECONDS));return value.get();
 }
 private static void waitTrue(ActivityScenario<MainActivity> s,String expr,String label)throws Exception{
  long end=SystemClock.elapsedRealtime()+60000;
  while(SystemClock.elapsedRealtime()<end){try{if("true".equals(eval(s,expr)))return;}catch(IllegalStateException transientActivity){}SystemClock.sleep(300);}
  String detail;try{detail=eval(s,STATUS);}catch(Exception e){detail="Activity unavailable";}
  fail(label+" : "+detail);
 }
 private static void click(ActivityScenario<MainActivity> s,String id)throws Exception{waitTrue(s,"!!document.querySelector('#"+id+"')&&!document.querySelector('#"+id+"').disabled","Bouton "+id);assertEquals("true",eval(s,"(()=>{document.querySelector('#"+id+"').click();return true})()"));}
 private static void status(ActivityScenario<MainActivity> s,String fr)throws Exception{waitTrue(s,"("+STATUS+").includes("+JSONObject.quote(fr)+")","Statut "+fr);}
 private static void form(ActivityScenario<MainActivity> s,String pass,boolean confirm)throws Exception{
  String q=JSONObject.quote(pass);
  assertEquals("true",eval(s,"(()=>{document.querySelector('#am-backup-password').value="+q+";"+(confirm?"document.querySelector('#am-backup-confirm').value="+q+";":"")+"document.querySelector('#am-backup-consent').checked=true;return true})()"));
 }
 private static void openMenu(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"!!document.querySelector('header')","Accueil réel");
  eval(s,"(()=>{document.querySelector('header').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1,pointerType:'touch'}));return true})()");
  waitTrue(s,"!!document.querySelector('#am-native-backup')","Menu technique appui long");
  eval(s,"(()=>{document.querySelector('header').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,pointerType:'touch'}));return true})()");
 }
 private static void picker(UiDevice d){assertTrue("SAF DocumentsUI absent",d.wait(Until.hasObject(By.pkg(Pattern.compile("com\\.(google\\.android|android)\\.documentsui"))),20000));}
 private static void save(UiDevice d){UiObject2 b=d.wait(Until.findObject(By.text(Pattern.compile("(?i)^save$|^enregistrer$"))),20000);if(b==null)b=d.findObject(By.res(Pattern.compile(".*:id/action_menu_save")));assertNotNull("Save DocumentsUI",b);b.click();}
 private static void noteFromHome(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Note')","Bouton Note accueil");
  eval(s,"(()=>{Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Note').click();return true})()");
  waitTrue(s,"!!document.querySelector('textarea')","Formulaire note");
  eval(s,"(()=>{const e=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,"+JSONObject.quote(NOTE)+");e.dispatchEvent(new Event('input',{bubbles:true}));return true})()");
  waitTrue(s,"Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('Enregistrer la remarque')&&!b.disabled)","Note saisie");
  eval(s,"(()=>{Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Enregistrer la remarque')).click();return true})()");
  waitTrue(s,"document.body.textContent.includes("+JSONObject.quote(NOTE)+")","Note fictive créée via vraie UI");
 }
 // Read real native SQLite plugin, not IDB. This fixture only seeds completed historical task/audio after empty DB guard.
 private static void seedNative(ActivityScenario<MainActivity>s)throws Exception{
  eval(s,"(()=>{window.__amSeed='pending';(async()=>{const p=window.Capacitor.Plugins.CapacitorSQLite,db='assistant_memoire_db';const q=async statement=>(await p.query({database:db,statement,values:[],readonly:false})).values;const count=async t=>Number((await q('SELECT COUNT(*) AS n FROM '+t))[0].n);if(await count('taches')!==0||await count('remarques')!==0||await count('file_audio')!==0||await count('lieux')!==63)throw Error('DB non vierge');const run=(statement,values)=>p.run({database:db,statement,values,transaction:true,readonly:false,returnMode:'no'});await run('INSERT INTO taches (id,titre,jour_semaine,date,heure,lieu_wilaya,lieu_personnalise,activite,statut,montant_dzd,frequence,date_debut,date_fin,validations_dates) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',['FM-C9-T1','FM-C9 tâche historique fictive','Ven','2020-01-03','08:30','Djelfa','Point fictif','Tache','fait',null,'ponctuel','2020-01-03',null,'[]']);await run('INSERT INTO file_audio (id,tache_id,chemin_fichier,donnees_base64,mime_type,transcription,duree_ms,statut,cree_le) VALUES (?,?,?,?,?,?,?,?,?)',['FM-C9-A1','FM-C9-T1','offline_notes/note_fictif.wav','UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=','audio/wav',null,0,'traite','2020-01-03T08:30:00.000Z']);const now=Date.now()-1000;localStorage.setItem('assistant_memoire_task_geo_target_v1_FM-C9-T1',JSON.stringify({taskId:'FM-C9-T1',target:{name:'Point fictif',wilaya:'Djelfa',latitude:1.23,longitude:4.56,accuracyMeters:5,capturedAt:now-100,confirmedAt:now,source:'device-gps-user-confirmed-v1',version:1}}));localStorage.setItem('assistant_memoire_web_fired_alarms_v1',JSON.stringify({'FM-C9-T1|2020-01-03|08:30':now}));window.__amSeed='ok';})().catch(e=>window.__amSeed='fail');return true})()");
  waitTrue(s,"window.__amSeed==='ok'","Fixture numérique SQLite réelle, GPS synthétique");
 }
 private static void counts(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"(()=>{const e=document.querySelector('#am-backup-counts');if(!e)return false;const a=Array.from(e.querySelectorAll('dt')).map((x,i)=>[x.textContent,e.querySelectorAll('dd')[i].textContent]);const m=Object.fromEntries(a);return m.taches==='1'&&m.lieux==='63'&&m.remarques==='1'&&m.file_audio==='1'&&m.gps_targets==='1'&&m.web_fired_alarms==='1'})()","Inventaire six sections réelles");
 }
 @Test public void nativeSQLiteSafBackupIndependentRestoreOfflineReopen()throws Exception{
  Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();assertEquals(ID,c.getPackageName());assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));assertEquals(0,c.getApplicationInfo().flags&android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP);
  // Grant only test application's runtime permissions; exemptions/exact settings prompts suppressed in TEST entry.
  android.app.UiAutomation ua=InstrumentationRegistry.getInstrumentation().getUiAutomation();
  ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_COARSE_LOCATION);
  ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_FINE_LOCATION);
  if(Build.VERSION.SDK_INT>=33)ua.grantRuntimePermission(ID,Manifest.permission.POST_NOTIFICATIONS);
  UiDevice device=UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
  String archiveName;
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   waitTrue(s,"Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Note')","Accueil vrai");
   // Ensure database ready via actual UI loaded; plugin query verifies SQLite instead of fallback.
   seedNative(s);
   noteFromHome(s);openMenu(s);
   form(s,PW,true);click(s,"am-backup-export");picker(device);device.pressBack();status(s,"Export annulé");
   form(s,PW,true);click(s,"am-backup-export");picker(device);save(device);status(s,"Fichier chiffré enregistré et relu");
   click(s,"am-backup-open");picker(device);device.pressBack();status(s,"Sélection annulée");
   click(s,"am-backup-open");picker(device);UiObject2 item=device.wait(Until.findObject(By.text(Pattern.compile("Assistant-Memoire-FM-Backup-.*\\.encrypted\\.json"))),20000);assertNotNull("Document SAF AM",item);archiveName=item.getText();item.click();status(s,"Archive locale sélectionnée");
   form(s,"MAUVAIS-MOT-DE-PASSE-123",false);click(s,"am-backup-preview");status(s,"REFUS");assertEquals("false",eval(s,"!!document.querySelector('#am-backup-restore')"));
   form(s,PW,false);click(s,"am-backup-preview");status(s,"Archive authentifiée");counts(s);
   form(s,PW,false);click(s,"am-backup-restore");status(s,"base SQLite indépendante créée, fermée, rouverte, vérifiée puis supprimée");
   eval(s,"(()=>{window.__amRuntimeToken='avant-fermeture';return true})()");
  }
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   waitTrue(s,"document.body.textContent.includes("+JSONObject.quote(NOTE)+")","Note persistante après nouvelle WebView");
   assertEquals("false",eval(s,"typeof window.__amRuntimeToken!=='undefined'"));
   openMenu(s);click(s,"am-backup-open");picker(device);UiObject2 item=device.wait(Until.findObject(By.text(archiveName)),20000);assertNotNull("Même document SAF",item);item.click();status(s,"Archive locale sélectionnée");form(s,PW,false);click(s,"am-backup-preview");status(s,"Archive authentifiée");counts(s);
  }
  assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));
 }
}
