package com.tatarhost.stickbrowser;

import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.hardware.usb.*;
import android.view.*;
import android.view.inputmethod.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.util.*;

public class MainActivity extends Activity {
    private static final String HOME="https://cheatlab.fun/flasher";
    private WebView web;
    private EditText address;
    private UsbManager usb;
    private UsbDeviceConnection connection;
    private UsbEndpoint inEndpoint,outEndpoint; private int interfaceId=-1;
    private String connectedId="";
    private LinearLayout root,bar;
    private final String ACTION_USB_PERMISSION="com.tatarhost.stickbrowser.USB_PERMISSION";

    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().setStatusBarColor(Color.rgb(8,8,8));
        getWindow().setNavigationBarColor(Color.rgb(8,8,8));
        usb=(UsbManager)getSystemService(USB_SERVICE);
        root=new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(Color.rgb(8,8,8));
        bar=new LinearLayout(this); bar.setPadding(8,8,8,8); bar.setGravity(Gravity.CENTER_VERTICAL); bar.setBackgroundColor(Color.rgb(18,18,18));
        address=new EditText(this); address.setSingleLine(true); address.setTextColor(Color.WHITE); address.setHintTextColor(0xff888888); address.setHint("Введите адрес сайта"); address.setTextSize(14); address.setPadding(12,0,12,0); address.setBackgroundColor(0xff292929);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setOnEditorActionListener((v,a,e)->{if(a==EditorInfo.IME_ACTION_GO){navigate(address.getText().toString());return true;}return false;});
        Button go=button("→"); go.setOnClickListener(v->navigate(address.getText().toString()));
        bar.addView(address,new LinearLayout.LayoutParams(0,dp(44),1)); bar.addView(go,new LinearLayout.LayoutParams(dp(48),dp(44)));
        root.addView(bar);
        web=new WebView(this); web.setBackgroundColor(Color.BLACK);
        WebSettings s=web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setSupportZoom(true); s.setBuiltInZoomControls(false); s.setJavaScriptCanOpenWindowsAutomatically(false); s.setAllowFileAccess(false); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW); if(Build.VERSION.SDK_INT>=26)s.setSafeBrowsingEnabled(true);
        web.addJavascriptInterface(new UsbBridge(),"AndroidUsb");
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r){String sc=r.getUrl().getScheme(); if("https".equals(sc))return false; return true;}
            @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){injectSerialPolyfill();}
            @Override public void onPageFinished(WebView v,String url){injectSerialPolyfill();address.setText(url);}
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onJsPrompt(WebView view,String url,String message,String defaultValue,JsPromptResult result){
                String[] lines=message.split("\\n");
                String[] items=lines.length>1?Arrays.copyOfRange(lines,1,lines.length):new String[]{"USB-устройство"};
                new AlertDialog.Builder(MainActivity.this).setTitle("Выбор USB-устройства")
                    .setItems(items,(dialog,which)->result.confirm(String.valueOf(which+1)))
                    .setNegativeButton("Отмена",(dialog,which)->result.cancel()).setOnCancelListener(dialog->result.cancel()).show();
                return true;
            }
        });
        root.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout nav=new LinearLayout(this); nav.setBackgroundColor(Color.rgb(16,16,16)); nav.setGravity(Gravity.CENTER);
        Button back=button("‹"),forward=button("›"),reload=button("↻"),home=button("⌂"),flash=button("USB");
        back.setOnClickListener(v->{if(web.canGoBack())web.goBack();}); forward.setOnClickListener(v->{if(web.canGoForward())web.goForward();}); reload.setOnClickListener(v->web.reload()); home.setOnClickListener(v->web.loadUrl("https://cheatlab.fun/")); flash.setOnClickListener(v->web.loadUrl(HOME));
        nav.addView(back,new LinearLayout.LayoutParams(0,dp(48),1));nav.addView(forward,new LinearLayout.LayoutParams(0,dp(48),1));nav.addView(reload,new LinearLayout.LayoutParams(0,dp(48),1));nav.addView(home,new LinearLayout.LayoutParams(0,dp(48),1));nav.addView(flash,new LinearLayout.LayoutParams(0,dp(48),1));root.addView(nav);
        setContentView(root); web.loadUrl(HOME);
    }
    private Button button(String t){Button b=new Button(this);b.setText(t);b.setTextColor(Color.WHITE);b.setAllCaps(false);b.setTextSize(16);b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xff292929));return b;}
    private int dp(int x){return (int)(x*getResources().getDisplayMetrics().density+.5f);}
    private void navigate(String raw){String u=raw.trim();if(!u.matches("(?i)^https?://.*")){if(u.contains(".")&&!u.contains(" "))u="https://"+u;else u="https://www.google.com/search?q="+Uri.encode(u);}web.loadUrl(u);}
    @Override public void onBackPressed(){if(web!=null&&web.canGoBack())web.goBack();else super.onBackPressed();}

    private void injectSerialPolyfill(){
        String js="(function(){if(navigator.serial&&typeof navigator.serial.requestPort==='function')return;const bridge=window.AndroidUsb;if(!bridge)return;"+
        "function devices(){try{return JSON.parse(bridge.listDevices())}catch(e){return []}}"+
        "class Port{constructor(d){this.d=d;this.readable=null;this.writable=null;this.opened=false;this.info={usbVendorId:d.vid,usbProductId:d.pid}}getInfo(){return this.info}"+
        "async open(o){const ok=await new Promise(resolve=>{bridge.requestPermission(this.d.id);let n=0;const t=setInterval(()=>{if(bridge.hasPermission(this.d.id)){clearInterval(t);resolve(true)}else if(++n>80){clearInterval(t);resolve(false)}},100)});if(!ok)throw new Error('USB permission denied');if(!bridge.open(this.d.id,o.baudRate||115200))throw new Error('Cannot open USB serial interface');this.opened=true;"+
        "const self=this;this.readable=new ReadableStream({async pull(c){if(!self.opened)return;let x=bridge.read();if(x){let raw=atob(x),a=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)a[i]=raw.charCodeAt(i);c.enqueue(a)}else await new Promise(r=>setTimeout(r,15))},cancel(){}});"+
        "this.writable=new WritableStream({write(chunk){let a=chunk instanceof Uint8Array?chunk:new Uint8Array(chunk);let s='';for(let i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);bridge.write(btoa(s))}})}"+
        "async setSignals(s){bridge.setSignals(!!s.dataTerminalReady,!!s.requestToSend)}async close(){this.opened=false;bridge.close();this.readable=null;this.writable=null}}"+
        "const serial={async getPorts(){return []},async requestPort(){let ds=devices();if(!ds.length)throw new Error('USB devices not found. Connect using OTG.');let labels=ds.map((d,i)=>(i+1)+'. '+d.name+' (VID '+d.vid+', PID '+d.pid+')').join('\\n');let n=prompt('Выбери USB-устройство:\\n'+labels,'1');let i=parseInt(n,10)-1;if(!Number.isInteger(i)||!ds[i])throw new Error('USB device not selected');return new Port(ds[i])},addEventListener(){},removeEventListener(){}};"+
        "Object.defineProperty(navigator,'serial',{value:serial,configurable:true});})();";
        web.evaluateJavascript(js,null);
    }

    public class UsbBridge {
        @JavascriptInterface public String listDevices(){JSONArray a=new JSONArray();for(UsbDevice d:usb.getDeviceList().values()){JSONObject o=new JSONObject();try{o.put("id",d.getDeviceName());o.put("name",d.getProductName()==null?"USB Serial":d.getProductName());o.put("vid",d.getVendorId());o.put("pid",d.getProductId());a.put(o);}catch(Exception ignored){}}return a.toString();}
        @JavascriptInterface public void requestPermission(String id){UsbDevice d=usb.getDeviceList().get(id);if(d==null)return;if(usb.hasPermission(d))return;PendingIntent p=PendingIntent.getBroadcast(MainActivity.this,0,new Intent(ACTION_USB_PERMISSION),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_MUTABLE);usb.requestPermission(d,p);}
        @JavascriptInterface public boolean hasPermission(String id){UsbDevice d=usb.getDeviceList().get(id);return d!=null&&usb.hasPermission(d);}
        @JavascriptInterface public boolean open(String id,int baud){UsbDevice d=usb.getDeviceList().get(id);if(d==null||!usb.hasPermission(d))return false;UsbDeviceConnection c=usb.openDevice(d);if(c==null)return false;UsbEndpoint in=null,out=null;UsbInterface chosen=null;for(int i=0;i<d.getInterfaceCount();i++){UsbInterface f=d.getInterface(i);UsbEndpoint ii=null,oo=null;for(int j=0;j<f.getEndpointCount();j++){UsbEndpoint e=f.getEndpoint(j);if(e.getType()==UsbConstants.USB_ENDPOINT_XFER_BULK){if(e.getDirection()==UsbConstants.USB_DIR_IN)ii=e;else oo=e;}}if(ii!=null&&oo!=null){chosen=f;in=ii;out=oo;break;}}if(chosen==null){c.close();return false;}if(!c.claimInterface(chosen,true)){c.close();return false;}connection=c;inEndpoint=in;outEndpoint=out;interfaceId=chosen.getId();connectedId=id;c.controlTransfer(0x21,0x22,0,interfaceId,null,0,100);byte[] line={(byte)(baud&255),(byte)((baud>>8)&255),(byte)((baud>>16)&255),(byte)((baud>>24)&255),0,0,8};c.controlTransfer(0x21,0x20,0,interfaceId,line,line.length,100);return true;}
        @JavascriptInterface public String read(){if(connection==null||inEndpoint==null)return "";byte[] b=new byte[512];int n=connection.bulkTransfer(inEndpoint,b,b.length,25);if(n<=0)return "";return android.util.Base64.encodeToString(Arrays.copyOf(b,n),android.util.Base64.NO_WRAP);}
        @JavascriptInterface public boolean write(String data){if(connection==null||outEndpoint==null)return false;try{byte[] b=android.util.Base64.decode(data,android.util.Base64.DEFAULT);return connection.bulkTransfer(outEndpoint,b,b.length,1000)==b.length;}catch(Exception e){return false;}}
        @JavascriptInterface public void setSignals(boolean dtr,boolean rts){if(connection!=null&&interfaceId>=0){int value=(dtr?1:0)|(rts?2:0);connection.controlTransfer(0x21,0x22,value,interfaceId,null,0,100);}}
        @JavascriptInterface public void close(){if(connection!=null){connection.close();connection=null;}inEndpoint=null;outEndpoint=null;interfaceId=-1;connectedId="";}
    }
}
