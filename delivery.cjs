const {execFile,spawn} = require('node:child_process');
const {promisify} = require('node:util');
const exec=promisify(execFile);
// Use the real client, not a session-specific legacy compatibility wrapper.
const hyprctl=require('node:fs').existsSync('/usr/bin/hyprctl')?'/usr/bin/hyprctl':'hyprctl';
const native=async args=>(await exec(hyprctl,args,{timeout:2500,maxBuffer:1024*1024})).stdout.trim();
function luaDispatch([,action,arg]){
 const address=/^address:0x[0-9a-f]+$/i;
 const quote=JSON.stringify;
 let expression;
 if(action==='focuswindow'&&address.test(arg))expression=`hl.dsp.focus({window=${quote(arg)}})`;
 else if(['resizewindowpixel','movewindowpixel'].includes(action)){
  const match=/^exact (-?\d+) (-?\d+),(address:0x[0-9a-f]+)$/i.exec(arg);
  if(match){const [,x,y,w]=match;expression=`hl.dsp.window.${action==='resizewindowpixel'?'resize':'move'}({x=${Number(x)},y=${Number(y)},relative=false,window=${quote(w)}})`;}
 }else if(action==='sendshortcut'){
  const match=/^(CTRL(?: SHIFT)?), V, (address:0x[0-9a-f]+)$/i.exec(arg);
  if(match){const [,mods,w]=match;expression=`hl.dsp.send_shortcut({mods=${quote(mods)},key="V",window=${quote(w)}})`;}
 }
 if(!expression)throw Error('Dispatcher Hyprland non pris en charge.');
 return ['eval',`local r=hl.dispatch(${expression}); assert(r and r.ok, r and r.error or "dispatch failed")`];
}
function createHypr(run=native){
 let modern;
 return async args=>{
  if(args[0]!=='dispatch')return run(args);
  if(!modern)modern=run(['version']).then(v=>{const m=/Hyprland (\d+)\.(\d+)/.exec(v);if(!m)throw Error('Version Hyprland inconnue.');return Number(m[1])>0||Number(m[2])>=55;}).catch(e=>{modern=null;throw e;});
  return run(await modern?luaDispatch(args):args);
 };
}
const hypr=createHypr();
async function active(){return JSON.parse(await hypr(['-j','activewindow']));}
function shortcut(w){return /terminal|kitty|alacritty|wezterm|foot|konsole|ghostty|scratchterm|nvterminal/i.test(w.class||'')?'CTRL SHIFT, V':'CTRL, V';}
async function copy(text){await new Promise((resolve,reject)=>{
 // wl-copy se détache après avoir acquis le presse-papiers. Attendre sa
 // sortie, sans pipes hérités par le processus qui conserve la sélection.
 const p=spawn('wl-copy',['--type','text/plain;charset=utf-8'],{stdio:['pipe','ignore','ignore']});
 const timer=setTimeout(()=>{p.kill('SIGTERM');reject(Error('Copie impossible.'));},2000);
 p.once('error',()=>{clearTimeout(timer);reject(Error('Copie impossible.'));});
 p.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('Copie impossible.'));});
 p.stdin.on('error',()=>{});p.stdin.end(text);
});}
async function deliver(text,target,valid=()=>true){
 if(!valid())return 'cancelled';
 await copy(text);
 const w=await active();
 if(!valid())return 'cancelled';
 // Ne jamais déplacer le focus : un changement de fenêtre conserve seulement la copie.
 if(!target.address || w.address!==target.address || w.class!==target.class)return 'copied';
 const response=await hypr(['dispatch','sendshortcut',`${shortcut(target)}, address:${target.address}`]);
 if(response!=='ok')return 'copied';
 return 'pasted';
}
module.exports={hypr,hyprctl,createHypr,active,shortcut,deliver,copy};
