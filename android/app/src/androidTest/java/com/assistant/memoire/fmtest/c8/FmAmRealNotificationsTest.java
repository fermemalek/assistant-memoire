package com.assistant.memoire.fmtest.c8;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.UiDevice;
import com.assistant.memoire.AlarmClockReceiver;
import com.assistant.memoire.MainActivity;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class FmAmRealNotificationsTest {
 private static final String ID="com.assistant.memoire.fmtest.c8";
 private static final String A="FM-AM-NOTIF-A", B="FM-AM-NOTIF-B";
 private static String eval(ActivityScenario<MainActivity>s,String js)throws Exception{
  AtomicReference<String> value=new AtomicReference<>();CountDownLatch done=new CountDownLatch(1);
  s.onActivity(a->{if(a.getBridge()==null||a.getBridge().getWebView()==null){value.set("null");done.countDown();return;}a.getBridge().getWebView().evaluateJavascript(js,v->{value.set(v);done.countDown();});});
  assertTrue("WebView JS timeout",done.await(12,TimeUnit.SECONDS));return value.get();
 }
 private static void waitTrue(ActivityScenario<MainActivity>s,String expr,String label)throws Exception{
  long end=SystemClock.elapsedRealtime()+60000;
  while(SystemClock.elapsedRealtime()<end){try{if("true".equals(eval(s,expr)))return;}catch(IllegalStateException transientActivity){}SystemClock.sleep(250);}
  fail(label+" : "+eval(s,"window.__fmNotifResult"));
 }
 private static void action(ActivityScenario<MainActivity>s,String action)throws Exception{
  waitTrue(s,"typeof window.__fmAmNotificationTest==='function'","Hook notifications TEST");
  eval(s,"(()=>{window.__fmNotifResult='pending';window.__fmAmNotificationTest("+JSONObject.quote(action)+").then(r=>window.__fmNotifResult=r).catch(e=>window.__fmNotifResult='fail: '+String(e));return true})()");
  waitTrue(s,"typeof window.__fmNotifResult==='string'&&window.__fmNotifResult!=='pending'","Action native "+action);
  assertEquals("Action native "+action+" : "+eval(s,"window.__fmNotifResult"),"\"ok\"",eval(s,"window.__fmNotifResult"));
 }
 private static void ready(ActivityScenario<MainActivity>s)throws Exception{
  waitTrue(s,"Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Note')","Accueil réel");
  // Wait the application's 800 ms debounce and native permission/channel calls.
  SystemClock.sleep(2500);
 }
 private static JSONArray store(Context c)throws Exception{
  String raw=c.getSharedPreferences(AlarmClockReceiver.PREFS_NAME,Context.MODE_PRIVATE).getString(AlarmClockReceiver.PREFS_KEY_ALARMS,"[]");
  return new JSONArray(raw);
 }
 private static JSONObject byBody(JSONArray arr,String body)throws Exception{
  for(int i=0;i<arr.length();i++){JSONObject row=arr.getJSONObject(i);if(row.optString("body").contains(body))return row;}
  return null;
 }
 private static PendingIntent pending(Context c,int id){
  Intent receiver=new Intent(c,AlarmClockReceiver.class);
  return PendingIntent.getBroadcast(c,id,receiver,PendingIntent.FLAG_NO_CREATE|PendingIntent.FLAG_IMMUTABLE);
 }
 private static StatusBarNotification active(NotificationManager nm,int id){
  for(StatusBarNotification n:nm.getActiveNotifications())if(n.getId()==id&&ID.equals(n.getPackageName()))return n;
  return null;
 }
 private static void assertBOnly(Context c,int aId,int bId,long due)throws Exception{
  JSONArray rows=store(c);assertEquals("Une seule alarme native gérée",1,rows.length());
  assertNull("A absente du registre natif",byBody(rows,A));JSONObject b=byBody(rows,B);assertNotNull("B maintenue",b);
  assertEquals(bId,b.getInt("id"));assertEquals(due,b.getLong("triggerAtMs"));
  assertNull("A PendingIntent annulé",pending(c,aId));assertNotNull("B PendingIntent existe",pending(c,bId));
 }
 @Test public void twoRealNativeRemindersCancelARecreateDeliverBOffline()throws Exception{
  Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();assertEquals(ID,c.getPackageName());
  assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));
  assertEquals(0,c.getApplicationInfo().flags&android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP);
  android.app.UiAutomation ua=InstrumentationRegistry.getInstrumentation().getUiAutomation();
  ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_COARSE_LOCATION);ua.grantRuntimePermission(ID,Manifest.permission.ACCESS_FINE_LOCATION);
  if(Build.VERSION.SDK_INT>=33)ua.grantRuntimePermission(ID,Manifest.permission.POST_NOTIFICATIONS);
  NotificationManager nm=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
  AlarmManager am=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
  assertNotNull(nm);assertNotNull(am);assertTrue("Notifications Android autorisées",nm.areNotificationsEnabled());
  if(Build.VERSION.SDK_INT>=31)assertTrue("Alarme exacte autorisée (aucun contournement)",am.canScheduleExactAlarms());
  int aId,bId;long due;
  // ACTUAL application's scheduler, persisted synthetic tasks.
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   ready(s);assertEquals("Aucune alarme native avant recette",0,store(c).length());action(s,"plan");
   JSONArray rows=store(c);assertEquals(2,rows.length());
   JSONObject a=byBody(rows,A), b=byBody(rows,B);assertNotNull(a);assertNotNull(b);
   aId=a.getInt("id");bId=b.getInt("id");due=b.getLong("triggerAtMs");
   assertNotEquals(aId,bId);assertEquals(due,a.getLong("triggerAtMs"));assertTrue("Temps restant suffisant",due-System.currentTimeMillis()>30000);
   assertNotNull(pending(c,aId));assertNotNull(pending(c,bId));
   assertNull(active(nm,aId));assertNull(active(nm,bId));
   action(s,"cancelA");assertBOnly(c,aId,bId,due);
   eval(s,"(()=>{window.__fmNotifRuntimeToken='ancienne-webview';return true})()");
  }
  // Full new Activity/WebView, old runtime token absent. App's own startup reschedules from SQLite.
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){
   ready(s);assertEquals("false",eval(s,"typeof window.__fmNotifRuntimeToken!=='undefined'"));
   assertEquals(PackageManager.PERMISSION_DENIED,c.getPackageManager().checkPermission(Manifest.permission.INTERNET,ID));
   assertTrue(nm.areNotificationsEnabled());if(Build.VERSION.SDK_INT>=31)assertTrue(am.canScheduleExactAlarms());
   assertBOnly(c,aId,bId,due);assertTrue("Recréation avant échéance",due>System.currentTimeMillis());
  }
  // No running Activity at delivery; no force-stop, no synthetic onReceive, no reboot claim.
  UiDevice.getInstance(InstrumentationRegistry.getInstrumentation()).pressHome();
  long deadline=SystemClock.elapsedRealtime()+Math.max(30000,due-System.currentTimeMillis()+35000);
  StatusBarNotification delivered=null;
  while(SystemClock.elapsedRealtime()<deadline){
   assertNull("A ne doit jamais être notifiée",active(nm,aId));
   delivered=active(nm,bId);if(delivered!=null)break;
   SystemClock.sleep(250);
  }
  assertNotNull("Notification B réellement reçue par l'OS après fermeture Activity",delivered);
  assertEquals(ID,delivered.getPackageName());assertEquals(bId,delivered.getId());
  Notification notification=delivered.getNotification();
  assertEquals(Notification.CATEGORY_ALARM,notification.category);
  assertEquals(AlarmClockReceiver.CHANNEL_ID,notification.getChannelId());
  assertTrue(String.valueOf(notification.extras.getCharSequence(Notification.EXTRA_TEXT)).contains(B));
  assertTrue("B reçue à échéance réelle",delivered.getPostTime()>=due-2000);
  assertNull(active(nm,aId));
  long cleanupDeadline=SystemClock.elapsedRealtime()+5000;
  while(store(c).length()!=0&&SystemClock.elapsedRealtime()<cleanupDeadline)SystemClock.sleep(100);
  assertEquals("Receiver a retiré alarme livrée du registre",0,store(c).length());
  // Clean up precisely the two fictional tasks. No deletion of existing notes/tasks.
  try(ActivityScenario<MainActivity>s=ActivityScenario.launch(MainActivity.class)){ready(s);action(s,"cleanup");}
  // Instrumentation-only cleanup of the exact two synthetic notification tokens.
  for(int id:new int[]{aId,bId}){PendingIntent p=pending(c,id);if(p!=null){am.cancel(p);p.cancel();}Intent show=new Intent(c,MainActivity.class);PendingIntent shown=PendingIntent.getActivity(c,id,show,PendingIntent.FLAG_NO_CREATE|PendingIntent.FLAG_IMMUTABLE);if(shown!=null)shown.cancel();nm.cancel(id);}
  assertNull(active(nm,aId));assertNull(active(nm,bId));assertNull(pending(c,aId));assertNull(pending(c,bId));assertEquals(0,store(c).length());
 }
}
