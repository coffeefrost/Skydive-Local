// Receives signed 16 kHz mono PCM over a private pipe. No audio files or network.
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <stdlib.h>
#include <dlfcn.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <libgen.h>

#define LOAD(name) __typeof__(name) *f_##name = dlsym(lib, #name); if (!f_##name) return 3
extern void vosk_set_log_level(int);
extern void *vosk_model_new(const char*);
extern void vosk_model_free(void*);
extern void *vosk_recognizer_new(void*,float);
extern void vosk_recognizer_free(void*);
extern int vosk_recognizer_accept_waveform_s(void*,const int16_t*,int);
extern const char* vosk_recognizer_result(void*);
extern const char* vosk_recognizer_partial_result(void*);
extern const char* vosk_recognizer_final_result(void*);

static void send_result(const char *value){
  for(const char *s=value; *s;++s) if(*s!='\r' && *s!='\n') putchar(*s);
  putchar('\n');fflush(stdout);
}
int main(void){
  char executable[PATH_MAX],full[PATH_MAX],library[PATH_MAX],model[PATH_MAX];
  uint32_t length=sizeof executable;
  if(_NSGetExecutablePath(executable,&length)|| !realpath(executable,full)) return 2;
  char *parent = dirname(full);
  snprintf(library,sizeof library,"%s/../Frameworks/libvosk.dylib",parent);
  snprintf(model,sizeof model,"%s/../Resources/voice/model",parent);
  void *lib = dlopen(library,RTLD_NOW|RTLD_LOCAL);
  if(!lib){fprintf(stderr,"%s\n",dlerror());return 3;}
  LOAD(vosk_set_log_level);LOAD(vosk_model_new);LOAD(vosk_model_free);
  LOAD(vosk_recognizer_new);LOAD(vosk_recognizer_free);
  LOAD(vosk_recognizer_accept_waveform_s);LOAD(vosk_recognizer_result);
  LOAD(vosk_recognizer_partial_result);LOAD(vosk_recognizer_final_result);
  f_vosk_set_log_level(-1);
  void *m=f_vosk_model_new(model); if(!m)return 4;
  void *r=f_vosk_recognizer_new(m,16000);if(!r)return 5;
  send_result("{\"ready\":true}");
  int16_t samples[1280];
  size_t n;
  char prev[8192]={0};
  while((n=fread(samples,sizeof(int16_t),1280,stdin))>0){
    int result=f_vosk_recognizer_accept_waveform_s(r,samples,(int)n);
    if(result<0)return 6;
    if(result){send_result(f_vosk_recognizer_result(r));prev[0]=0;}
    else{
      const char *partial=f_vosk_recognizer_partial_result(r);
      if(strcmp(partial,prev)){send_result(partial);strlcpy(prev,partial,sizeof prev);}
    }
  }
  send_result(f_vosk_recognizer_final_result(r));
  f_vosk_recognizer_free(r);f_vosk_model_free(m);dlclose(lib);
  return 0;
}
