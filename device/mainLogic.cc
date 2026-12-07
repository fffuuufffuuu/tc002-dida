#include "uart/ProtocolSender.h"
#include "managers/McuManager.h"
#include "managers/AudioManager.h"
#include "pages/PageBase.h"
#include "manager/ConfigManager.h"
#include "storage/StoragePreferences.h"
#include "os/SystemProperties.h"
#include "base/log.h"
#include "quickjs.h"
#include "device_bundle.h"
#include <chrono>
#include <deque>
#include <mutex>
#include <cstring>
#include <fstream>
#include <cstdio>
#include <atomic>
#include <pthread.h>

namespace {
class Display : public PageBase {
public:
    void draw() override {}
    void onEnter() override {}
    void onExit() override {}
    void submit(const uint8_t* bytes) {
        if (frame.size() == 2496 && std::memcmp(frame.data(), bytes, 2496) == 0) return;
        frame.assign(bytes, bytes + 2496);
        sendLedData(frame);
    }
private:
    std::vector<uint8_t> frame;
};
Display display;
JSRuntime* runtime = nullptr;
JSContext* context = nullptr;
JSValue inputFunction, frameFunction;
const char* const recordsKey = "tc002.prototype.completed.v1";
const char* const galleryKey = "tc002.gallery.v1";
struct Key { int code, status; int64_t time; };
std::deque<Key> inputs;
std::mutex inputLock;
std::atomic<int> batteryPercent{-1};
std::atomic<bool> batteryReadPending{false};
pthread_t batteryReader;
bool batteryReaderStarted = false;
int64_t nextBatteryRead = 0;
int64_t nowMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count();
}
void enqueue(int code, int status) {
    std::lock_guard<std::mutex> guard(inputLock);
    inputs.push_back({code,status,nowMs()});
}
JSValue play(JSContext* ctx, JSValueConst, int argc, JSValueConst* args) {
    if (argc != 2) return JS_UNDEFINED;
    const char* name = JS_ToCString(ctx,args[0]);
    if (!name) return JS_EXCEPTION;
    std::string filename(name);
    JS_FreeCString(ctx,name);
    int volume = 0;
    if (JS_ToInt32(ctx,&volume,args[1]) < 0) return JS_EXCEPTION;
    if (volume > 0 && (filename=="focus" || filename=="break" || filename=="preview" || filename=="countdown")) {
        auto& audio = awtrix::AudioManager::getInstance();
        audio.setVolume(std::min(6,std::max(1,(volume*6+5)/10)));
        audio.playAudio(CONFIGMANAGER->getResFilePath((filename+".mp3").c_str()));
    }
    return JS_UNDEFINED;
}
JSValue stop(JSContext*, JSValueConst, int, JSValueConst*) {
    awtrix::AudioManager::getInstance().stopAudio();
    return JS_UNDEFINED;
}
void* queryBattery(void*) {
    batteryPercent.store(McuManager::getInstance().queryBatteryPower().first);
    batteryReadPending.store(false);
    return nullptr;
}
void joinBatteryReader() {
    if (batteryReaderStarted) {
        pthread_join(batteryReader, nullptr);
        batteryReaderStarted = false;
    }
}
JSValue readBattery(JSContext* ctx, JSValueConst, int, JSValueConst*) {
    const auto now = nowMs();
    if (now >= nextBatteryRead && !batteryReadPending.load()) {
        joinBatteryReader();
        nextBatteryRead = now + 5000;
        // The first MCU read may wait for a serial reply. Keep it off the UI timer.
        batteryReadPending.store(true);
        batteryReaderStarted = pthread_create(&batteryReader, nullptr, queryBattery, nullptr) == 0;
        if (!batteryReaderStarted) batteryReadPending.store(false);
    }
    const int percent = batteryPercent.load();
    return percent >= 0 && percent <= 100 ? JS_NewInt32(ctx, percent) : JS_NULL;
}
JSValue snapshot(JSContext* ctx, JSValueConst, int, JSValueConst*) {
    std::ifstream in("/tmp/tc002-bridge.json",std::ios::binary | std::ios::ate);
    const std::streamoff size=in.tellg();
    if (size<=0 || size>65536) return JS_NULL;
    std::string data(static_cast<size_t>(size),'\0');
    in.seekg(0);
    if (!in.read(&data[0],size)) return JS_NULL;
    return JS_NewStringLen(ctx,data.data(),data.size());
}
bool exportJson(const char* tmp, const char* path, const std::string& json) {
    std::ofstream out(tmp,std::ios::binary | std::ios::trunc);
    out<<json;
    out.close();
    return out && std::rename(tmp,path)==0;
}
void exportRecords(const std::string& json) {
    exportJson("/tmp/tc002-focus.next","/tmp/tc002-focus.json",json);
}
JSValue save(JSContext* ctx, JSValueConst, int argc, JSValueConst* args) {
    if (argc==1) {
        const char* json=JS_ToCString(ctx,args[0]);
        if (!json) return JS_EXCEPTION;
        StoragePreferences::putString(recordsKey,json);
        exportRecords(json);
        JS_FreeCString(ctx,json);
    }
    return JS_UNDEFINED;
}
JSValue saveGallery(JSContext* ctx, JSValueConst, int argc, JSValueConst* args) {
    if (argc!=1) return JS_FALSE;
    const char* json=JS_ToCString(ctx,args[0]);
    if (!json) return JS_EXCEPTION;
    const bool saved=StoragePreferences::putString(galleryKey,json);
    JS_FreeCString(ctx,json);
    return JS_NewBool(ctx,saved);
}
JSValue reportGallery(JSContext* ctx, JSValueConst, int argc, JSValueConst* args) {
    if (argc!=1) return JS_UNDEFINED;
    const char* json=JS_ToCString(ctx,args[0]);
    if (!json) return JS_EXCEPTION;
    exportJson("/tmp/tc002-gallery.next","/tmp/tc002-gallery.json",json);
    JS_FreeCString(ctx,json);
    return JS_UNDEFINED;
}
void reportError() {
    JSValue error=JS_GetException(context);
    const char* message=JS_ToCString(context,error);
    LOGE_TRACE("TC002 six pages: %s",message ? message : "JS error");
    JS_FreeCString(context,message); JS_FreeValue(context,error);
}
}
static S_ACTIVITY_TIMEER REGISTER_ACTIVITY_TIMER_TAB[] = {{1,80}};
static void onUI_init() {
    SystemProperties::setString("sys.zkapp.state","running");
    McuManager::getInstance().initialize(new PixelMcuProto::McuParse("/dev/ttyS1",1500000));
    std::string version;
    McuManager::getInstance().queryMcuVersion(version);
    runtime=JS_NewRuntime();
    if (!runtime) return;
    context=JS_NewContext(runtime);
    if (!context) return;
    JSValue global=JS_GetGlobalObject(context);
    const auto saved=StoragePreferences::getString(recordsKey,"[]");
    const auto gallery=StoragePreferences::getString(galleryKey,"null");
    exportRecords(saved);
    JS_SetPropertyStr(context,global,"savedRecords",JS_NewString(context,saved.c_str()));
    JS_SetPropertyStr(context,global,"savedGallery",JS_NewString(context,gallery.c_str()));
    JS_SetPropertyStr(context,global,"storeGallery",JS_NewCFunction(context,saveGallery,"storeGallery",1));
    JS_SetPropertyStr(context,global,"reportGallery",JS_NewCFunction(context,reportGallery,"reportGallery",1));
    JS_SetPropertyStr(context,global,"readSnapshot",JS_NewCFunction(context,snapshot,"readSnapshot",0));
    JS_SetPropertyStr(context,global,"readBattery",JS_NewCFunction(context,readBattery,"readBattery",0));
    JS_SetPropertyStr(context,global,"playClip",JS_NewCFunction(context,play,"playClip",2));
    JS_SetPropertyStr(context,global,"stopClip",JS_NewCFunction(context,stop,"stopClip",0));
    JS_SetPropertyStr(context,global,"storeRecords",JS_NewCFunction(context,save,"storeRecords",1));
    JSValue result=JS_Eval(context,deviceBundle,sizeof(deviceBundle)-1,"device.js",JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(result)) reportError();
    JS_FreeValue(context,result);
    inputFunction=JS_GetPropertyStr(context,global,"deviceInput");
    frameFunction=JS_GetPropertyStr(context,global,"deviceFrame");
    JS_FreeValue(context,global);
    KeyManager::getInstance().addKeyEventCallback(enqueue);
    KeyManager::getInstance().start();
}
static bool onUI_Timer(int) {
    if (!context || !JS_IsFunction(context,frameFunction)) return false;
    std::deque<Key> pending;
    { std::lock_guard<std::mutex> guard(inputLock); pending.swap(inputs); }
    for (const auto& key : pending) {
        JSValue args[]={JS_NewInt32(context,key.code),JS_NewInt32(context,key.status),JS_NewInt64(context,key.time)};
        JSValue result=JS_Call(context,inputFunction,JS_UNDEFINED,3,args);
        if (JS_IsException(result)) reportError();
        for (auto arg : args) JS_FreeValue(context,arg);
        JS_FreeValue(context,result);
    }
    JSValue now=JS_NewInt64(context,nowMs());
    JSValue result=JS_Call(context,frameFunction,JS_UNDEFINED,1,&now);
    JS_FreeValue(context,now);
    if (JS_IsException(result)) { reportError(); return false; }
    size_t size=0;
    uint8_t* bytes=JS_GetArrayBuffer(context,&size,result);
    if (bytes && size==52*16*3) display.submit(bytes);
    JS_FreeValue(context,result);
    return true;
}
static void onUI_quit() {
    KeyManager::getInstance().removeKeyEventCallback(enqueue);
    KeyManager::getInstance().stop();
    joinBatteryReader();
    if (context) {
        JS_FreeValue(context,inputFunction); JS_FreeValue(context,frameFunction);
        JS_FreeContext(context); context=nullptr;
    }
    if (runtime) { JS_FreeRuntime(runtime); runtime=nullptr; }
}
static void onUI_intent(const Intent*) {}
static void onUI_show() {}
static void onUI_hide() {}
static void onProtocolDataUpdate(const SProtocolData&) {}
static bool onmainActivityTouchEvent(const MotionEvent&) {return false;}
