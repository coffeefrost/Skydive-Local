type Bridge = {postMessage:(value:Record<string,unknown>)=>Promise<any>};
const bridge:Bridge|undefined=(window as any).webkit?.messageHandlers?.skydive;
export const native=!!bridge;
export async function mac(op:string, args:Record<string,unknown>={}) {
  if (!bridge) throw new Error('Use the Skydive Local Mac app for this feature.');
  return bridge.postMessage({op,...args});
}
export type Shot={image:string,token?:string,app?:string};
export type Capture={stop:()=>void,frame:()=>string};
export async function startLive(preview:HTMLImageElement, error:(s:string)=>void):Promise<Capture>{
  let stopped=false,latest='',timer=0,sequence=-1;
  let stream:MediaStream|undefined,video:HTMLVideoElement|undefined;
  const canvas=document.createElement('canvas');
  const stop=()=>{
    if(stopped)return;
    stopped=true;
    clearTimeout(timer);
    latest='';
    preview.removeAttribute('src');
    if(native) void mac('liveStop').catch(()=>{});
    stream?.getTracks().forEach(t=>t.stop());
    if(video)video.srcObject=null;
  };
  const abort=(e:string)=>{if(!stopped){stop();error(e)}};
  try {
    if(native) await mac('liveStart');
    else {
      if(!navigator.mediaDevices?.getDisplayMedia)throw new Error('Screen capture is unavailable here. Use the Mac app or Chrome.');
      stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:12,max:15}},audio:false});
      stream.getVideoTracks()[0].onended=()=>abort('Screen sharing ended.');
      video=document.createElement('video');
      video.muted=video.playsInline=true;
      video.srcObject=stream;
      await video.play();
    }
    let missingSince=Date.now();
    async function next(){
      if(stopped)return;
      try {
        let image='';
        if(native){
          const data=await mac('liveFrame',{sequence});
          sequence=data.sequence;
          if(data.available===false){
            // The native stream lost its valid frame (e.g. blank/suspended).
            // Clear the thumbnail and cached JPEG, never reuse it for Send.
            latest='';preview.removeAttribute('src');sequence=-1;
          }else image=data.image;
        }else if(video?.videoWidth){
          const scale=Math.min(1600/video.videoWidth,1);
          canvas.width=video.videoWidth*scale;
          canvas.height=video.videoHeight*scale;
          canvas.getContext('2d')?.drawImage(video,0,0,canvas.width,canvas.height);
          image=canvas.toDataURL('image/jpeg',.83);
        }
        if(stopped)return;
        if(image){preview.src=latest=image;missingSince=0}
        if(!latest){
          if(!missingSince)missingSince=Date.now();
          if(Date.now()-missingSince>10000)throw new Error('No current screen frames received. Check Screen Recording access and try again.');
        }
        timer=window.setTimeout(next,80);
      }catch(e){abort(e instanceof Error?e.message:typeof e==='string'&&e.trim()?e:'Screen preview stopped. Check Screen Recording access and try again.')}
    }
    void next();
    return {stop,frame:()=>latest};
  }catch(e){stop();throw e}
}

export async function jpeg(file:File):Promise<string>{
  if(file.size>18000000 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type))throw new Error('Choose a PNG, JPG, GIF or WebP image under 18 MB.');
  const img=new Image();
  img.src=URL.createObjectURL(file);
  try{
    await img.decode();
    const scale=Math.min(1,1800/Math.max(img.width,img.height));
    const c=document.createElement('canvas');
    c.width=Math.max(1,img.width*scale); c.height=Math.max(1,img.height*scale);
    const ctx=c.getContext('2d')!;
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(img,0,0,c.width,c.height);
    return c.toDataURL('image/jpeg',.9);
  }finally{URL.revokeObjectURL(img.src)}
}

// A small luminance sample avoids repeated requests for static desktops and cursor jitter.
export function fingerprint(preview:HTMLImageElement):Uint8Array|null {
  if(!preview.naturalWidth)return null;
  const c=document.createElement('canvas');
  c.width=96;c.height=60;
  const ctx=c.getContext('2d')!;
  ctx.drawImage(preview,0,0,c.width,c.height);
  const pixels=ctx.getImageData(0,0,c.width,c.height).data;
  const values=new Uint8Array(c.width*c.height);
  for(let i=0;i<values.length;i++)values[i]=(pixels[4*i]+pixels[4*i+1]*2+pixels[4*i+2])/4;
  return values;
}
export function changed(a:Uint8Array|null,b:Uint8Array|null){
  if(!b)return false;
  if(!a)return true;
  let count=0;
  for(let i=0;i<b.length;i++) if(Math.abs(a[i]-b[i])>12 && ++count>16)return true;
  return false;
}
