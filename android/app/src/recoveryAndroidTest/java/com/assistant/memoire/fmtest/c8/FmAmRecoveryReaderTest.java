package com.assistant.memoire.fmtest.c8;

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
public class FmAmRecoveryReaderTest {
 private static final String ID="com.assistant.memoire.fmtest.c8";
 private static final String PW="FICTIF-ROUTE003-SAF-phrase-123";
 // Deliberately distinct from C12's filename regex, preserving same-device nonreg independence.
 private static final String FILE="FM-AM-ROUTE003-FICTIF.encrypted.json";
 private static final String STATUS="document.querySelector('#am-backup-status')?.textContent||''";
 private static final String TAG="FmAmRoute003";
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
  String detail;try{detail=eval(s,"JSON.stringify(window.__fmRouteResult||null)+' : ' +("+STATUS+")+' : '+(document.querySelector('[role=alert]')?.textContent||'')");}catch(Exception e){detail="Activity unavailable";}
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
 @Test(timeout=300000L) public void realSqliteReadonlyRecoveryColdReaderAndRollbackWithoutSourceWrites()throws Exception{
  Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
  assertEquals(ID,c.getPackageName());assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));assertEquals(0,c.getApplicationInfo().flags&android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP);
  android.app.UiAutomation ua=InstrumentationRegistry.getInstrumentation().getUiAutomation();ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_COARSE_LOCATION);ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_FINE_LOCATION);if(Build.VERSION.SDK_INT>=33)ua.grantRuntimePermission(ID,Manifest.permission.POST_NOTIFICATIONS);
  UiDevice device=UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());NotificationManager nm=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);assertNotNull(nm);
  JSONObject baseline,seed,source;String stageName,stageBytes,alarms;Set<Integer> notifications;File stageFile;
  phase("launch source");
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   legacyReady(s);alarms=alarmStore(c);notifications=activeIds(nm);assertEquals("Aucune alarme synthétique active avant test",0,new org.json.JSONArray(alarms).length());
   baseline=run(s,"baseline");seed=run(s,"seed");assertNotEquals(baseline.getString("logical"),seed.getString("logical"));
   openMenu(s);form(s,PW,true);click(s,"am-backup-export");picker(device);saveDistinct(device);status(s,"Fichier chiffré enregistré et relu");
   source=run(s,"editSource");assertNotEquals(seed.getString("logical"),source.getString("logical"));assertNotEquals(seed.getString("audioHash"),source.getString("audioHash"));assertNotEquals(seed.getLong("history"),source.getLong("history"));
   click(s,"am-backup-open");picker(device);UiObject2 f=device.wait(Until.findObject(By.text(FILE)),20000);assertNotNull("Archive SAF de cette recette introuvable",f);f.click();status(s,"Archive locale sélectionnée");
   form(s,PW,false);click(s,"am-backup-preview");status(s,"Archive authentifiée");countsInUi(s,"#am-backup-counts dl",seed.getJSONObject("counts"));
   form(s,PW,false);click(s,"am-backup-route-preview");status(s,"Copie indépendante préparée");
   JSONObject captured=run(s,"captureStage");assertEquals(source.getString("logical"),captured.getString("logical"));stageName=captured.getString("stageName");
   assertTrue(stageName.matches("fm_am_recovery_[0-9a-f]{32}"));stageFile=c.getDatabasePath(stageName+"SQLite.db");stageBytes=fileSha(stageFile);
   assertEquals("false",eval(s,"!!document.querySelector('#am-recovery-readonly')"));eval(s,"(()=>{window.__fmOldSourceToken='source-runtime';return true})()");
   click(s,"am-backup-route-reload");recoveryVisible(s,seed);assertEquals("false",eval(s,"typeof window.__fmOldSourceToken!=='undefined'"));
   JSONObject probe=run(s,"probeRecovery");assertEquals(seed.getString("logical"),probe.getString("logical"));assertEquals(seed.getString("audioHash"),probe.getString("audioHash"));assertEquals(4.56,probe.getDouble("gps"),0.000001);assertEquals(seed.getLong("history"),probe.getLong("history"));
   assertTrue(probe.getBoolean("readonly"));assertEquals(13,probe.getInt("guards"));assertEquals(stageBytes,fileSha(stageFile));assertEquals(alarms,alarmStore(c));assertEquals(notifications,activeIds(nm));
   eval(s,"(()=>{window.__fmRecoveryToken='recovery-runtime';return true})()");
   phase("close first reader activity");
  }
  phase("first reader activity closed; launch second reader");
  // New Android Activity + WebView, same readonly stage still selected; no fake reboot.
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   recoveryVisible(s,seed);assertEquals("false",eval(s,"typeof window.__fmRecoveryToken!=='undefined'"));
   JSONObject probe=run(s,"probeRecovery");assertEquals(seed.getString("logical"),probe.getString("logical"));assertEquals(stageName,probe.getString("stageName"));assertEquals(stageBytes,fileSha(stageFile));assertEquals(alarms,alarmStore(c));assertEquals(notifications,activeIds(nm));
   click(s,"am-recovery-return");legacyReady(s);JSONObject returned=run(s,"sourceAfter");assertEquals(source.getString("logical"),returned.getString("logical"));assertEquals(source.getString("audioHash"),returned.getString("audioHash"));assertEquals(7.89,returned.getDouble("gps"),0.000001);assertEquals(source.getLong("history"),returned.getLong("history"));assertEquals(stageBytes,fileSha(stageFile));
   phase("close returned source activity");
  }
  phase("returned source activity closed; launch final source");
  // Source cold reopening and exact fixture cleanup, preserving possible earlier C12 data.
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   legacyReady(s);JSONObject returned=run(s,"sourceAfter");assertEquals(source.getString("logical"),returned.getString("logical"));assertEquals(stageBytes,fileSha(stageFile));
   phase("cleanup exact fixture");
   JSONObject clean=run(s,"cleanup");assertTrue(clean.getBoolean("stageDeleted"));assertEquals(baseline.getString("logical"),clean.getString("logical"));assertFalse(stageFile.exists());assertEquals(alarms,alarmStore(c));assertEquals(notifications,activeIds(nm));
  }
  phase("all activities closed, complete");
  assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));
 }
}
