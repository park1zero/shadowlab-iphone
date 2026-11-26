// All media is ephemeral. Tokens discard permission/results arriving after navigation.
export class MediaSession {
  constructor(env, callbacks={}) { this.env=env; this.cb=callbacks; this.epoch=0; this.speechEpoch=0; this.pending=false; this.rec=null; this.stream=null; this.recognition=null; this.url=null; }
  notify(message) { this.cb.status?.(message); }
  clearAudio() { if(this.url) this.env.URL.revokeObjectURL(this.url); this.url=null; this.cb.audio?.(null); }
  stopSpeech() {
    if (this.player) {
      this.player.onended = this.player.onerror = null;
      this.player.pause();
      this.player = null;
    }
    if(this.cb.nativeSpeech && this.utterance)this.cb.nativeSpeech.engine.stop().catch(()=>{}); this.speechEpoch++; this.env.clearTimeout(this.repeatTimer); if(this.utterance && !this.cb.nativeSpeech)this.env.speechSynthesis?.cancel(); this.utterance=null; this.cb.play?.(''); }
  stopRecognition() { const r=this.recognition; this.recognition=null; if(r){r.onresult=r.onerror=r.onend=null;try{r.abort();}catch{}} this.cb.recognition?.(false); }
  cancelRecording() { this.epoch++; this.pending=false; this.env.clearTimeout(this.recordTimer); const r=this.rec; this.rec=null; if(r){r.onstop=r.ondataavailable=r.onerror=null;try{if(r.state!=='inactive')r.stop();}catch{}} this.stream?.getTracks().forEach(t=>t.stop());this.stream=null;this.cb.recording?.(false,false); }
  leave() {this.stopSpeech();this.stopRecognition();this.cancelRecording();this.clearAudio();}
  pauseForBackground() {this.stopSpeech();this.stopRecognition();if(this.pending)this.cancelRecording();else this.endRecording();}
  speak(text,{speed=.9,rate=speed,voice='',count=1,gap=2}={}) {
    this.stopSpeech();this.stopRecognition();this.cancelRecording();
    const clip = !voice && this.cb.clipFor?.(text);
    if (clip) {
      this.playClip(clip, rate, count, gap);
      return;
    }
    const synth=this.env.speechSynthesis, Utterance=this.env.SpeechSynthesisUtterance;
    const native=this.cb.nativeSpeech;
    if(!native&&(!synth||!Utterance)){this.notify('이 브라우저는 영어 읽기를 지원하지 않습니다.');return;}
    const token=this.speechEpoch;
    const run=n=>{
      if(token!==this.speechEpoch)return;
      const u=native?{}:new Utterance(text);this.utterance=u;u.lang='en-US';u.rate=rate;
      const voices=native?native.voices().filter(v=>v.localService):synth.getVoices();
      u.voice=voices.find(v=>(v.voiceURI||v.name)===voice)||voices.find(v=>/^en(?:[-_]|$)/i.test(v.lang))||null;
      if(u.voice)u.lang=u.voice.lang;
      this.cb.play?.(`재생 ${count-n+1} / ${count}`);
      u.onend=()=>{if(token!==this.speechEpoch)return;if(n>1){this.cb.play?.('잠시 쉬어가세요');this.repeatTimer=this.env.setTimeout(()=>run(n-1),gap*1000);}else{this.utterance=null;this.cb.play?.('재생 완료');}};
      u.onerror=e=>{if(token===this.speechEpoch&&!['canceled','interrupted'].includes(e.error)){this.cb.play?.('재생 실패');this.notify('음성을 재생하지 못했습니다. 다른 영어 음성을 선택하거나 다시 눌러보세요.');}};
      if(native){
        const request={text,lang:u.lang,rate};
        if(u.voice)request.voice=native.voices().indexOf(u.voice);
        native.engine.speak(request).then(u.onend,error=>{
          if(token!==this.speechEpoch)return;
          this.cb.play?.('재생 실패');
          const message=String(error?.message||error);
          this.notify(/language is not supported/i.test(message)
            ? '현재 기본 TTS 엔진에서 미국 영어를 지원하지 않습니다. 기기 음성 설정에서 영어 예문을 재생해 보세요.'
            : '기기 음성 재생을 시작하지 못했습니다. 잠시 후 미리 듣기를 다시 눌러 주세요.');
        });
        return;
      }
      try{synth.speak(u);}catch{this.notify('영어 음성 재생을 시작하지 못했습니다.');}
    };run(count);
  }
  playClip(clip, rate, count, gap) {
    const player = new this.env.Audio('data:audio/mpeg;base64,' + clip);
    this.player = player;
    player.playbackRate = rate;
    let iteration = 0;
    const fail = () => {
      if (this.player !== player) return;
      this.stopSpeech();
      this.cb.play?.('재생 실패');
      this.notify('내장 음성을 재생하지 못했습니다. 설정에서 다른 영어 음성을 선택해 보세요.');
    };
    const play = () => {
      if (this.player !== player) return;
      this.cb.play?.(`재생 ${++iteration} / ${count}`);
      player.play().catch(fail);
    };
    player.onerror = fail;
    player.onended = () => {
      if (iteration === count) {
        this.player = null;
        this.cb.play?.('재생 완료');
      } else {
        this.cb.play?.('잠시 쉬어가세요');
        this.repeatTimer = this.env.setTimeout(play, gap * 1000);
      }
    };
    play();
  }
  async startRecording() {
    if(this.pending||this.rec)return;
    if(!this.env.navigator.mediaDevices?.getUserMedia||!this.env.MediaRecorder){this.notify('녹음은 HTTPS 주소와 지원되는 브라우저에서 사용할 수 있습니다.');return;}
    this.stopSpeech();this.stopRecognition();this.clearAudio();
    const token=++this.epoch;this.pending=true;this.cb.recording?.(false,true);
    let acquired;
    try{
      acquired=await this.env.navigator.mediaDevices.getUserMedia({audio:true});
      if(token!==this.epoch){acquired.getTracks().forEach(t=>t.stop());return;}
      this.stream=acquired;
      const M=this.env.MediaRecorder;
      const mime=['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(t=>M.isTypeSupported?.(t));
      const r=new M(acquired,mime?{mimeType:mime}:undefined);this.rec=r;
      const chunks=[];
      r.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
      r.onstop=()=>{
        acquired.getTracks().forEach(t=>t.stop());
        if(token!==this.epoch)return;
        this.env.clearTimeout(this.recordTimer);this.stream=null;this.rec=null;this.pending=false;this.cb.recording?.(false,false);
        if(!chunks.length){this.notify('녹음 데이터가 없습니다. 마이크를 확인하고 다시 시도하세요.');return;}
        const blob=new this.env.Blob(chunks,{type:r.mimeType||chunks[0]?.type||'audio/mp4'});
        this.clearAudio();this.url=this.env.URL.createObjectURL(blob);this.cb.audio?.({url:this.url,type:blob.type});this.notify('녹음이 끝났습니다. 원음과 비교해 들어보세요.');
      };
      r.onerror=()=>{if(token!==this.epoch)return;this.cancelRecording();this.notify('녹음 중 오류가 발생했습니다. 다시 시도하세요.');};
      r.start();this.pending=false;this.cb.recording?.(true,false);
      this.recordTimer=this.env.setTimeout(()=>this.endRecording(),120000);
    }catch(e){acquired?.getTracks().forEach(t=>t.stop());if(token!==this.epoch)return;this.cancelRecording();this.notify(e.name==='NotAllowedError'?'마이크 권한이 거부되었습니다. 브라우저의 사이트 설정에서 마이크를 허용하세요.':e.name==='NotFoundError'?'사용할 수 있는 마이크가 없습니다.':'녹음을 시작하지 못했습니다. 마이크 연결과 HTTPS 주소를 확인하세요.');}
  }
  endRecording(){if(this.rec?.state==='recording'){try{this.rec.stop();}catch{this.cancelRecording();}}}
  recognize(onResult) {
    if(this.recognition){this.stopRecognition();return;}
    const R=this.env.SpeechRecognition||this.env.webkitSpeechRecognition;
    if(!R){this.notify('이 환경은 음성 인식을 지원하지 않습니다. 직접 입력으로 연습할 수 있어요.');return;}
    if(this.env.navigator.onLine===false){this.notify('오프라인에서는 직접 입력을 이용하세요.');return;}
    this.stopSpeech();this.cancelRecording();const token=this.epoch;
    try{
      const r=new R();this.recognition=r;r.lang='en-US';r.continuous=false;r.interimResults=false;
      r.onresult=e=>{if(token===this.epoch&&this.recognition===r)onResult(Array.from(e.results).map(x=>x[0].transcript).join(' '));};
      r.onerror=e=>{if(this.recognition!==r)return;const msgs={'not-allowed':'음성 인식 권한이 거부되었습니다.','service-not-allowed':'브라우저에서 음성 인식 서비스를 사용할 수 없습니다.','no-speech':'음성을 듣지 못했습니다. 다시 말해주세요.','network':'음성 인식 서비스에 연결하지 못했습니다.','audio-capture':'마이크를 사용할 수 없습니다.'};this.notify(msgs[e.error]||'음성 인식이 중단되었습니다. 직접 입력할 수 있어요.');};
      r.onend=()=>{if(this.recognition===r){this.recognition=null;this.cb.recognition?.(false);}};
      r.start();this.cb.recognition?.(true);
    }catch{this.stopRecognition();this.notify('음성 인식을 시작하지 못했습니다. 직접 입력을 이용하세요.');}
  }
}
