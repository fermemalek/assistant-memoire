package com.assistant.memoire.fmtest.c15;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import com.assistant.memoire.AlarmClockReceiver;
import com.assistant.memoire.MainActivity;
import java.io.File;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class FmAmAdoptionTrialTest {
 private static final String ID="com.assistant.memoire.fmtest.c15";
 private static final String PW="FICTIF-ROUTE003-SAF-phrase-123";
 // Deliberately distinct from C12's filename regex, preserving same-device nonreg independence.
 private static final String FILE="FM-AM-C15-FICTIF.encrypted.json";
 private static final String STATUS="document.querySelector('#am-backup-status')?.textContent||''";
 private static final String TAG="FmAmAdoptionC15";
 private static void phase(String name){Log.i(TAG,"PHASE "+name+" @"+SystemClock.elapsedRealtime());}
 // Do not call ActivityScenario.onActivity per poll: it waits synchronously for
 // instrumentation idle, before our JS latch. Observe RESUMED activity only on main,
 // and bound both posting and WebView callback with one latch.
 private static String eval(ActivityScenario<MainActivity>s,String js)throws Exception{
  AtomicReference<String> value=new AtomicReference<>(); AtomicReference<Throwable> error=new AtomicReference<>(); CountDownLatch done=new CountDownLatch(1); AtomicBoolean expired=new AtomicBoolean(false);
  assertTrue("WebView main handler",new Handler(Looper.getMainLooper()).post(()->{
   if(expired.get()){done.countDown();return;}
   try{
    MainActivity target=null;
    for(Activity activity:ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)){
     if(activity instanceof MainActivity){if(target!=null)throw new IllegalStateException("Plusieurs activités AM reprises");target=(MainActivity)activity;}
    }
    if(target==null||target.getBridge()==null||target.getBridge().getWebView()==null){value.set("null");done.countDown();return;}
    if(!expired.get())target.getBridge().getWebView().evaluateJavascript(js,v->{value.set(v);done.countDown();});else done.countDown();
   }catch(Throwable e){error.set(e);done.countDown();}
  }));
  try{assertTrue("Délai WebView main/JS",done.await(8,TimeUnit.SECONDS));}finally{expired.set(true);}if(error.get()!=null)throw new AssertionError("WebView évaluation",error.get());return value.get();
 }
 private static void waitTrue(ActivityScenario<MainActivity>s,String expression,String label)throws Exception{
  phase("wait "+label);
  long until=SystemClock.elapsedRealtime()+45000;
  while(SystemClock.elapsedRealtime()<until){if("true".equals(eval(s,expression))){phase("ok "+label);return;}SystemClock.sleep(200);}
  String detail;try{detail=eval(s,"JSON.stringify(window.__fmC15Result||window.__fmRouteResult||null)+' : ' +("+STATUS+")+' : '+(document.querySelector('[role=alert]')?.textContent||'')");}catch(Exception e){detail="Activity unavailable";}
  fail(label+" : "+detail);
 }
 private static JSONObject run(ActivityScenario<MainActivity>s,String action)throws Exception{
  waitTrue(s,"typeof window.__fmAmRoute003==='function'","Probe APK TEST");
  phase("dispatch probe "+action);
  eval(s,"(()=>{window.__fmRouteResult='pending';window.__fmAmRoute003("+JSONObject.quote(action)+").then(r=>window.__fmRouteResult=r).catch(e=>window.__fmRouteResult={ok:false,error:String(e)});return true})()");
  waitTrue(s,"window.__fmRouteResult!==null&&typeof window.__fmRouteResult==='object'","Probe "+action);
  String raw=eval(s,"JSON.stringify(window.__fmRouteResult)");
  JSONObject r=new JSONObject((String)new JSONTokener(raw).nextValue());assertTrue(action+" : "+r.toString(),r.getBoolean("ok"));phase("validated probe "+action);return r;
 }
 private static void click(ActivityScenario<MainActivity>s,String id)throws Exception{waitTrue(s,"!!document.querySelector('#"+id+"')&&!document.querySelector('#"+id+"').disabled","Bouton "+id);assertEquals("true",eval(s,"(()=>{document.querySelector('#"+id+"').click();return true})()"));}
 private static void status(ActivityScenario<MainActivity>s,String text)throws Exception{waitTrue(s,"("+STATUS+").includes("+JSONObject.quote(text)+")","Statut "+text);}
 private static void form(ActivityScenario<MainActivity>s,String password,boolean confirm)throws Exception{
  String p=JSONObject.quote(password);
  assertEquals("true",eval(s,"(()=>{document.querySelector('#am-backup-password').value="+p+";"+(confirm?"document.querySelector('#am-backup-confirm').value="+p+";":"")+"document.querySelector('#am-backup-consent').checked=true;return true})()"));
 }
 private static void legacyReady(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Note')&&!document.querySelector('#am-recovery-readonly')","Accueil source réel");
  SystemClock.sleep(2500); // Native startup synchronisation debounce; completed fixtures only.
 }
 private static void openMenu(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"!!document.querySelector('header')","En-tête accueil");
  eval(s,"(()=>{document.querySelector('header').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1,pointerType:'touch'}));return true})()");
  waitTrue(s,"!!document.querySelector('#am-native-backup')","Appui long ouvre menu natif");
  eval(s,"(()=>{document.querySelector('header').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1,pointerType:'touch'}));return true})()");
 }
 private static void picker(UiDevice d){assertTrue("DocumentsUI réel absent",d.wait(Until.hasObject(By.pkg(Pattern.compile("com\\.(google\\.android|android)\\.documentsui"))),20000));}
 private static void saveDistinct(UiDevice d){
  UiObject2 name=d.wait(Until.findObject(By.res(Pattern.compile(".*:id/filename"))),15000);
  if(name==null)name=d.findObject(By.clazz("android.widget.EditText"));
  assertNotNull("Nom de fichier DocumentsUI éditable",name);name.setText(FILE);assertEquals(FILE,name.getText());
  UiObject2 save=d.wait(Until.findObject(By.text(Pattern.compile("(?i)^save$|^enregistrer$"))),15000);
  if(save==null)save=d.findObject(By.res(Pattern.compile(".*:id/action_menu_save")));
  assertNotNull("Save DocumentsUI",save);save.click();
 }
 private static void countsInUi(ActivityScenario<MainActivity>s,String selector,JSONObject counts)throws Exception{
  String expr="(()=>{const e=document.querySelector("+JSONObject.quote(selector)+");if(!e)return false;const a=Array.from(e.querySelectorAll('dt')).map((x,i)=>[x.textContent,e.querySelectorAll('dd')[i].textContent]);const r=Object.fromEntries(a),w="+counts.toString()+";return Object.keys(w).length===6&&Object.keys(w).every(k=>Number(r[k])===w[k])})()";
  waitTrue(s,expr,"Six sections dans UI réelle");
 }
 private static String alarmStore(Context c){return c.getSharedPreferences(AlarmClockReceiver.PREFS_NAME,Context.MODE_PRIVATE).getString(AlarmClockReceiver.PREFS_KEY_ALARMS,"[]");}
 private static Set<Integer> activeIds(NotificationManager nm){Set<Integer> ids=new TreeSet<>();for(StatusBarNotification n:nm.getActiveNotifications())if(ID.equals(n.getPackageName()))ids.add(n.getId());return ids;}
 private static String fileSha(File f)throws Exception{
  assertTrue("Fichier SQLite existe",f.isFile());MessageDigest d=MessageDigest.getInstance("SHA-256");
  try(FileInputStream in=new FileInputStream(f)){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1)d.update(b,0,n);}
  StringBuilder out=new StringBuilder();for(byte v:d.digest())out.append(String.format("%02x",v&255));return out.toString();
 }
 private static void recoveryVisible(ActivityScenario<MainActivity>s,JSONObject seed)throws Exception{
  waitTrue(s,"!!document.querySelector('#am-recovery-readonly')&&document.body.textContent.includes('FM-ROUTE003-TASK-ARCHIVE')&&document.body.textContent.includes('FM-ROUTE003-NOTE-ARCHIVE')&&document.body.textContent.includes('FM-ROUTE003-ARCHIVE.wav')","Vrai lecteur froid de récupération");
  assertEquals("false",eval(s,"document.body.textContent.includes('FM-ROUTE003-TASK-SOURCE')||document.body.textContent.includes('FM-ROUTE003-NOTE-SOURCE')"));
  assertEquals("false",eval(s,"!!document.querySelector('#am-native-backup')||!!document.querySelector('header')"));
  countsInUi(s,"#am-recovery-readonly dl",seed.getJSONObject("counts"));
 }

 private static final String EDIT="FM-C15-NOTE-CANDIDATE-EDITED";
 private static final String TRIAL_PW="FICTIF-C15-copie-locale-123";
 private static JSONObject probe(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"typeof window.__fmC15Probe==='function'","Probe natif C15");
  assertEquals("true",eval(s,"(()=>{window.__fmC15Result='pending';window.__fmC15Probe().then(r=>window.__fmC15Result=r).catch(e=>window.__fmC15Result={ok:false,error:String(e)});return true})()"));
  waitTrue(s,"window.__fmC15Result!==null&&typeof window.__fmC15Result==='object'","Probe indépendant C15");
  JSONObject r=new JSONObject((String)new JSONTokener(eval(s,"JSON.stringify(window.__fmC15Result)")).nextValue());
  assertTrue("Probe C15 : "+r,r.getBoolean("ok"));return r;
 }
 private static void trialForm(ActivityScenario<MainActivity>s,boolean credentials)throws Exception{
  String p=JSONObject.quote(TRIAL_PW);
  assertEquals("true",eval(s,"(()=>{"+(credentials?"document.querySelector('#am-trial-pw').value="+p+";document.querySelector('#am-trial-confirm').value="+p+";":"")+"document.querySelector('#am-trial-consent').checked=true;return true})()"));
 }
 private static void trialActive(ActivityScenario<MainActivity>s,JSONObject expected,String note)throws Exception{
  waitTrue(s,"!!document.querySelector('#am-trial-active')&&document.querySelector('#am-trial-note-text')?.value==="+JSONObject.quote(note),"Vraie UI candidate note "+note);
  assertEquals("false",eval(s,"!!document.querySelector('#am-recovery-readonly')||!!document.querySelector('#am-native-backup')||!!document.querySelector('header')"));
  countsInUi(s,"#am-trial-active dl",expected.getJSONObject("counts"));
 }
 private static void checkState(JSONObject result,String state,String origin,String candidate,String expectedNote)throws Exception{
  JSONObject row=result.getJSONObject("row");assertEquals(state,row.getString("state"));assertEquals(origin,row.getString("origin"));assertEquals(candidate,row.getString("candidate"));assertEquals(expectedNote,result.getString("note"));
 }
 private static void unchanged(JSONObject before,JSONObject after)throws Exception{
  assertEquals(before.getString("others"),after.getString("others"));assertEquals(before.getString("task"),after.getString("task"));assertEquals(before.getString("audioHash"),after.getString("audioHash"));assertEquals(before.getDouble("gps"),after.getDouble("gps"),0.000001);assertEquals(before.getLong("history"),after.getLong("history"));
  JSONObject a=before.getJSONObject("counts"),b=after.getJSONObject("counts");assertEquals(6,a.length());assertEquals(6,b.length());for(java.util.Iterator<String> keys=a.keys();keys.hasNext();){String k=keys.next();assertEquals(a.getInt(k),b.getInt(k));}
 }
 private static void noAlarmChange(Context c,NotificationManager nm,String alarms,Set<Integer> notifications){
  assertEquals(alarms,alarmStore(c));assertEquals(notifications,activeIds(nm));
 }
 private static void setEdit(ActivityScenario<MainActivity>s)throws Exception{
  assertEquals("true",eval(s,"(()=>{const note=document.querySelector('#am-trial-note');if(note.value!=='FM-AM-ROUTE003-N'){note.value='FM-AM-ROUTE003-N';note.dispatchEvent(new Event('change',{bubbles:true}))};return true})()"));
  waitTrue(s,"document.querySelector('#am-trial-note')?.value==='FM-AM-ROUTE003-N'","Note fixture sélectionnée");
  String t=JSONObject.quote(EDIT);
  assertEquals("true",eval(s,"(()=>{const e=document.querySelector('#am-trial-note-text');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,"+t+");e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#am-trial-edit-consent').checked=true;return true})()"));
 }
 private static void park(ActivityScenario<MainActivity>s)throws Exception{
  assertEquals("true",eval(s,"(()=>{document.querySelector('#am-trial-edit-consent').checked=true;return true})()"));
  click(s,"am-trial-park");legacyReady(s);
 }
 @Test(timeout=300000L) public void realNativeCandidateEditParkResumePreservesSourceAndArchive()throws Exception{
  Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
  assertEquals(ID,c.getPackageName());assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));assertEquals(0,c.getApplicationInfo().flags&android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP);
  android.app.UiAutomation ua=InstrumentationRegistry.getInstrumentation().getUiAutomation();ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_COARSE_LOCATION);ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_FINE_LOCATION);if(Build.VERSION.SDK_INT>=33)ua.grantRuntimePermission(ID,Manifest.permission.POST_NOTIFICATIONS);
  UiDevice device=UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());NotificationManager nm=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);assertNotNull(nm);
  JSONObject baseline,seed,source,prepared,edited;String origin,candidate,originBytes,alarms;Set<Integer> notices;File originFile,candidateFile;
  phase("launch source C15 distinct");
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   legacyReady(s);alarms=alarmStore(c);notices=activeIds(nm);assertEquals(0,new org.json.JSONArray(alarms).length());
   baseline=run(s,"baseline");seed=run(s,"seed");assertNotEquals(baseline.getString("logical"),seed.getString("logical"));
   openMenu(s);form(s,PW,true);click(s,"am-backup-export");picker(device);saveDistinct(device);status(s,"Fichier chiffré enregistré et relu");
   source=run(s,"editSource");assertNotEquals(seed.getString("logical"),source.getString("logical"));assertNotEquals(seed.getString("audioHash"),source.getString("audioHash"));
   click(s,"am-backup-open");picker(device);UiObject2 f=device.wait(Until.findObject(By.text(FILE)),20000);assertNotNull("Archive SAF C15",f);f.click();status(s,"Archive locale sélectionnée");
   form(s,PW,false);click(s,"am-backup-preview");status(s,"Archive authentifiée");countsInUi(s,"#am-backup-counts dl",seed.getJSONObject("counts"));
   form(s,PW,false);click(s,"am-backup-route-preview");status(s,"Copie indépendante préparée");
   JSONObject captured=run(s,"captureStage");assertEquals(source.getString("logical"),captured.getString("logical"));
   origin=captured.getString("stageName");assertTrue(origin.matches("fm_am_recovery_[a-f0-9]{32}"));originFile=c.getDatabasePath(origin+"SQLite.db");originBytes=fileSha(originFile);
   click(s,"am-backup-route-reload");recoveryVisible(s,seed);
   JSONObject readonly=run(s,"probeRecovery");assertTrue(readonly.getBoolean("readonly"));assertEquals(seed.getString("logical"),readonly.getString("logical"));assertEquals(13,readonly.getInt("guards"));assertEquals(originBytes,fileSha(originFile));noAlarmChange(c,nm,alarms,notices);
   phase("create third independent candidate via C15 UI");
   waitTrue(s,"!!document.querySelector('#am-trial-prepare')","Préparation candidate disponible");
   trialForm(s,true);click(s,"am-trial-prepare");waitTrue(s,"document.querySelector('#am-trial-state')?.textContent.includes('prepared')","Catalogue préparé");
   prepared=probe(s);candidate=prepared.getJSONObject("row").getString("candidate");assertTrue(candidate.matches("fm_am_recovery_[a-f0-9]{32}"));assertNotEquals(origin,candidate);candidateFile=c.getDatabasePath(candidate+"SQLite.db");assertTrue(candidateFile.isFile());
   assertEquals(seed.getString("logical"),prepared.getString("logical"));checkState(prepared,"prepared",origin,candidate,"FM-ROUTE003-NOTE-ARCHIVE");
   assertEquals(seed.getString("audioHash"),prepared.getString("audioHash"));assertEquals(seed.getLong("history"),prepared.getLong("history"));assertEquals(4.56,prepared.getDouble("gps"),0.000001);assertEquals(originBytes,fileSha(originFile));noAlarmChange(c,nm,alarms,notices);
   trialForm(s,false);click(s,"am-trial-activate");trialActive(s,prepared,"FM-ROUTE003-NOTE-ARCHIVE");
   JSONObject active=probe(s);checkState(active,"active",origin,candidate,"FM-ROUTE003-NOTE-ARCHIVE");assertEquals(prepared.getString("logical"),active.getString("logical"));unchanged(prepared,active);
   int gen=active.getJSONObject("row").getInt("generation");phase("edit note real candidate UI");
   setEdit(s);click(s,"am-trial-edit");waitTrue(s,"Number(document.querySelector('#am-trial-generation')?.textContent)>"+gen+"&&!document.querySelector('#am-trial-edit')?.disabled","Edition candidat confirmée UI");
   edited=probe(s);checkState(edited,"active",origin,candidate,EDIT);assertNotEquals(prepared.getString("logical"),edited.getString("logical"));unchanged(prepared,edited);assertEquals(originBytes,fileSha(originFile));noAlarmChange(c,nm,alarms,notices);
   eval(s,"(()=>{window.__fmC15OldRuntime='candidate';return true})()");phase("close candidate Activity");
  }
  phase("cold Activity candidate, then park");
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   trialActive(s,edited,EDIT);assertEquals("false",eval(s,"typeof window.__fmC15OldRuntime!=='undefined'"));
   JSONObject cold=probe(s);checkState(cold,"active",origin,candidate,EDIT);assertEquals(edited.getString("logical"),cold.getString("logical"));unchanged(edited,cold);
   park(s);JSONObject returned=run(s,"sourceAfter");assertEquals(source.getString("logical"),returned.getString("logical"));assertEquals(source.getString("audioHash"),returned.getString("audioHash"));assertEquals(7.89,returned.getDouble("gps"),0.000001);assertEquals(source.getLong("history"),returned.getLong("history"));assertEquals(originBytes,fileSha(originFile));assertTrue(candidateFile.isFile());
   JSONObject parked=probe(s);checkState(parked,"parked",origin,candidate,EDIT);assertEquals(edited.getString("logical"),parked.getString("logical"));unchanged(edited,parked);noAlarmChange(c,nm,alarms,notices);
   phase("close source Activity");
  }
  phase("cold source, recover parked candidate through menu");
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   legacyReady(s);JSONObject returned=run(s,"sourceAfter");assertEquals(source.getString("logical"),returned.getString("logical"));openMenu(s);
   waitTrue(s,"!!document.querySelector('#am-trial-resume')","Reprise candidate visible source");
   assertEquals("true",eval(s,"(()=>{document.querySelector('#am-trial-parked input[type=checkbox]').checked=true;return true})()"));click(s,"am-trial-resume");
   trialActive(s,edited,EDIT);JSONObject resumed=probe(s);checkState(resumed,"active",origin,candidate,EDIT);assertEquals(edited.getString("logical"),resumed.getString("logical"));unchanged(edited,resumed);assertEquals(originBytes,fileSha(originFile));noAlarmChange(c,nm,alarms,notices);
   phase("park final, preserve candidate and source");
   park(s);JSONObject finalSource=run(s,"sourceAfter");assertEquals(source.getString("logical"),finalSource.getString("logical"));assertEquals(originBytes,fileSha(originFile));assertTrue(candidateFile.isFile());
   JSONObject finalParked=probe(s);checkState(finalParked,"parked",origin,candidate,EDIT);assertEquals(edited.getString("logical"),finalParked.getString("logical"));unchanged(edited,finalParked);noAlarmChange(c,nm,alarms,notices);
  }
  phase("complete; disposable test package retains separate candidate and archive");
  assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));
 }
}
