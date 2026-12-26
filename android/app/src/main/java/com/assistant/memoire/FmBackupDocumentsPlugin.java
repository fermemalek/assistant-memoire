package com.assistant.memoire;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name="FmBackupDocuments")
public class FmBackupDocumentsPlugin extends Plugin {
    public static final int MAX_WIRE=4*1024*1024;
    private final AtomicBoolean busy=new AtomicBoolean(false);
    private volatile byte[] pending;
    private static final String[] FIELDS={"format","version","algorithm","kdf","iterations","appId","schemaVersion","salt","nonce","ciphertext"};
    private static JSObject result(String status){JSObject out=new JSObject();out.put("status",status);return out;}
    private boolean sandbox(){return "com.assistant.memoire.fmtest.c15".equals(getContext().getPackageName());}
    @PluginMethod public void qualification(PluginCall call){if(!sandbox()){call.reject("Réservé à la recette AM.");return;}call.resolve(result("test-sandbox"));}
    private boolean begin(PluginCall call){if(!sandbox()){call.reject("Réservé à la recette AM.");return false;}if(!busy.compareAndSet(false,true)){call.reject("Sélection déjà en cours.");return false;}return true;}
    private static String utf8(byte[] data) throws Exception{return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(data)).toString();}
    private static byte[] encode(String text)throws Exception{if(text==null||text.length()>MAX_WIRE)throw new IllegalArgumentException();ByteBuffer b=StandardCharsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(CharBuffer.wrap(text));if(b.remaining()>MAX_WIRE)throw new IllegalArgumentException();byte[] out=new byte[b.remaining()];b.get(out);return out;}
    static void encryptedOnly(String text)throws Exception{
        JSONObject j=new JSONObject(text);if(j.length()!=FIELDS.length)throw new IllegalArgumentException();for(String k:FIELDS)if(!j.has(k))throw new IllegalArgumentException();
        if(!"FM_BACKUP_ENCRYPTED_V1".equals(j.getString("format"))||j.getInt("version")!=1||!"AES-GCM-256".equals(j.getString("algorithm"))||!"PBKDF2-HMAC-SHA256".equals(j.getString("kdf"))||j.getInt("iterations")!=600000||!"AM".equals(j.getString("appId"))||!"AM-SQLite-v2-GPS-v1-LOCAL-v1".equals(j.getString("schemaVersion")))throw new IllegalArgumentException();
        for(String k:new String[]{"salt","nonce","ciphertext"}){Object raw=j.get(k);if(!(raw instanceof String))throw new IllegalArgumentException();String s=(String)raw;byte[] b=Base64.decode(s,Base64.NO_WRAP);try{if(!Base64.encodeToString(b,Base64.NO_WRAP).equals(s)||(k.equals("salt")&&b.length!=16)||(k.equals("nonce")&&b.length!=12)||(k.equals("ciphertext")&&b.length<=16))throw new IllegalArgumentException();}finally{Arrays.fill(b,(byte)0);}}
    }
    private boolean localDocument(Uri uri){if(uri==null||!"content".equals(uri.getScheme())||!DocumentsContract.isDocumentUri(getContext(),uri))return false;String a=uri.getAuthority();return "com.android.externalstorage.documents".equals(a)||"com.android.providers.downloads.documents".equals(a)||"com.android.providers.media.documents".equals(a);}
    private byte[] readBounded(Uri uri)throws Exception{try(InputStream in=getContext().getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){if(in==null)throw new IllegalStateException();byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){if(n==0||out.size()>MAX_WIRE-n)throw new IllegalArgumentException();out.write(buf,0,n);}return out.toByteArray();}}
    private Intent chooser(String action){return new Intent(action).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_LOCAL_ONLY,true);}
    private void wipe(){if(pending!=null)Arrays.fill(pending,(byte)0);pending=null;busy.set(false);}
    @PluginMethod public void createEncrypted(PluginCall call){if(!begin(call))return;try{String name=call.getString("filename"),text=call.getString("text");if(name==null||!name.matches("Assistant-Memoire-FM-Backup-[0-9]{4}-[0-9]{2}-[0-9]{2}\\.encrypted\\.json"))throw new IllegalArgumentException();pending=encode(text);encryptedOnly(text);startActivityForResult(call,chooser(Intent.ACTION_CREATE_DOCUMENT).putExtra(Intent.EXTRA_TITLE,name),"created");}catch(Exception e){wipe();call.reject("Export chiffré indisponible ou trop volumineux (4 Mio maximum).");}}
    @ActivityCallback private void created(PluginCall call,ActivityResult event){
      if(call==null){wipe();return;}if(event.getResultCode()!=Activity.RESULT_OK){wipe();call.resolve(result("cancelled"));return;}
      Uri uri=event.getData()==null?null:event.getData().getData();byte[] data=pending;pending=null;
      if(data==null||!localDocument(uri)){if(data!=null)Arrays.fill(data,(byte)0);wipe();call.reject("Destination locale non validée; aucun export confirmé.");return;}
      try{execute(()->{try{try(OutputStream out=getContext().getContentResolver().openOutputStream(uri,"wt")){if(out==null)throw new IllegalStateException();out.write(data);out.flush();}byte[] check=readBounded(uri);try{if(!Arrays.equals(data,check))throw new IllegalStateException();}finally{Arrays.fill(check,(byte)0);}JSObject res=result("saved");res.put("bytes",data.length);call.resolve(res);}catch(Exception e){call.reject("Fichier non vérifié. Il peut être incomplet: ne pas l'utiliser.");}finally{Arrays.fill(data,(byte)0);wipe();}});}catch(Exception e){Arrays.fill(data,(byte)0);wipe();call.reject("Écriture non confirmée.");}
    }
    @PluginMethod public void openEncrypted(PluginCall call){if(!begin(call))return;try{startActivityForResult(call,chooser(Intent.ACTION_OPEN_DOCUMENT),"opened");}catch(Exception e){wipe();call.reject("Sélecteur local indisponible.");}}
    @ActivityCallback private void opened(PluginCall call,ActivityResult event){if(call==null){wipe();return;}if(event.getResultCode()!=Activity.RESULT_OK){wipe();call.resolve(result("cancelled"));return;}Uri uri=event.getData()==null?null:event.getData().getData();if(!localDocument(uri)){wipe();call.reject("Fichier local requis.");return;}try{execute(()->{byte[] bytes=null;try{bytes=readBounded(uri);String text=utf8(bytes);encryptedOnly(text);JSObject res=result("opened");res.put("text",text);call.resolve(res);}catch(Exception e){call.reject("Fichier chiffré AM invalide ou trop volumineux (4 Mio maximum).");}finally{if(bytes!=null)Arrays.fill(bytes,(byte)0);wipe();}});}catch(Exception e){wipe();call.reject("Lecture non confirmée.");}}
}
