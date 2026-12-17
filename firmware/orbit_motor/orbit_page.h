// The Orbit control page, served by the ESP32 at http://<device>/orbit.
// It drives the motor and the LEDs through WLED's JSON API, so WLED's own page (http://<device>/) keeps working too.
#pragma once

static const char ORBIT_PAGE[] PROGMEM = R"orbitpage(<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#111">
<title>Orbit</title>
<style>
:root{--bg:#111;--card:#1c1c1e;--line:#2c2c2e;--text:#f2f2f2;--dim:#9a9aa0;--accent:#ffb340;--on:#34c759}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.4 -apple-system,system-ui,sans-serif;padding:16px;padding-bottom:40px}
main{max-width:520px;margin:0 auto}
header{display:flex;align-items:center;justify-content:space-between;margin:4px 0 16px}
h1{font-size:24px;margin:0}h2{font-size:15px;margin:0 0 12px;color:var(--dim);font-weight:600;text-transform:uppercase;letter-spacing:.05em}
#dot{width:10px;height:10px;border-radius:50%;background:#ff453a;display:inline-block;margin-right:6px}#dot.ok{background:var(--on)}
.card{background:var(--card);border-radius:14px;padding:16px;margin-bottom:14px}
.row{display:flex;align-items:center;gap:12px;margin:10px 0}.row>label{flex:0 0 92px;color:var(--dim);font-size:14px}
input[type=range]{flex:1;accent-color:var(--accent);height:28px}
.val{min-width:64px;text-align:right;font-variant-numeric:tabular-nums}
button{font:inherit;color:var(--text);background:var(--line);border:0;border-radius:10px;padding:10px 14px;cursor:pointer}
button.big{width:100%;padding:14px;font-size:18px;font-weight:600}
button.go{background:var(--on);color:#000}button.stop{background:#ff453a}
.seg2{display:flex;background:var(--line);border-radius:10px;padding:3px;flex:1}.seg2 button{flex:1;background:none;padding:8px}.seg2 button.sel{background:#48484a}
select{flex:1;font:inherit;color:var(--text);background:var(--line);border:0;border-radius:10px;padding:9px;min-width:0}
input[type=color]{width:52px;height:36px;border:0;background:none;padding:0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}.grid button.sel{outline:2px solid var(--accent)}
.sub{border-top:1px solid var(--line);margin-top:14px;padding-top:6px}.sub h3{margin:8px 0;font-size:16px}
.note{color:var(--dim);font-size:13px}a{color:var(--accent)}
</style></head><body><main>
<header><h1>Orbit</h1><span class="note"><span id="dot"></span><span id="conn">connecting</span></span></header>

<section class="card"><h2>Motor</h2>
<button id="mGo" class="big go">Start</button>
<div class="row"><label>Speed</label><input id="mRpm" type="range" min="0" max="60" step="0.5"><span class="val" id="mRpmV"></span></div>
<div class="row"><label>Direction</label><div class="seg2"><button id="dF">Forward</button><button id="dR">Reverse</button></div></div>
<div class="row"><label>Turning at</label><span id="mNow" class="val" style="text-align:left">0 rpm</span></div>
</section>

<section class="card"><h2>Lights</h2>
<button id="lOn" class="big">On</button>
<div class="row"><label>Brightness</label><input id="lBri" type="range" min="1" max="255"><span class="val" id="lBriV"></span></div>
<div id="psBox"><h2 style="margin-top:14px">Presets</h2><div class="grid" id="ps"></div>
<p class="note" id="psNone" hidden>No presets yet. Set the lights up below or in the full WLED page, then save a preset there.</p></div>
<div id="segs"></div>
</section>

<section class="card"><h2>Setup</h2>
<p class="note">38 LEDs, split at start-up: Ring (0 to 15) on GPIO 16; Strip 1 (16 to 26) and Strip 2 (27 to 37) on GPIO 17.</p>
<p><a href="/">Full WLED controls</a> &middot; <a href="/settings/um">Motor settings</a></p>
</section>
</main>
<script>
const $=id=>document.getElementById(id);let S=null,effects=[],pals=[],busy=0,last=0;
async function api(path,body){const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});if(!r.ok)throw Error(r.status);return r.json()}
function send(o){busy=Date.now();o.v=true;api('/json/state',o).then(s=>{S=s;draw()}).catch(()=>conn(false))}
function conn(ok){$('dot').className=ok?'ok':'';$('conn').textContent=ok?'connected':'offline'}
let tmr={};function later(k,f,ms=150){clearTimeout(tmr[k]);tmr[k]=setTimeout(f,ms)}
const hex=c=>'#'+(c||[0,0,0]).slice(0,3).map(x=>x.toString(16).padStart(2,'0')).join('');
const rgb=h=>[1,3,5].map(i=>parseInt(h.substr(i,2),16));
function opts(list){return list.map((n,i)=>n&&n!='RSVD'&&n[0]!='-'?`<option value="${i}">${n}</option>`:'').join('')}
function draw(){if(!S)return;const m=S.orbit||{};conn(true);
 if(!m.max){$('mGo').disabled=true;$('mNow').textContent='motor module not running'}
 $('mRpm').max=m.max||60;if(document.activeElement!=$('mRpm'))$('mRpm').value=m.rpm;$('mRpmV').textContent=(+$('mRpm').value).toFixed(1)+' rpm';
 $('mGo').textContent=m.on?'Stop':'Start';$('mGo').className='big '+(m.on?'stop':'go');
 $('dF').className=m.rev?'':'sel';$('dR').className=m.rev?'sel':'';$('mNow').textContent=(m.now||0).toFixed(1)+' rpm';
 $('lOn').textContent=S.on?'Turn lights off':'Turn lights on';$('lOn').className='big '+(S.on?'':'go');
 if(document.activeElement!=$('lBri'))$('lBri').value=S.bri;$('lBriV').textContent=Math.round($('lBri').value/2.55)+'%';
 document.querySelectorAll('#ps button').forEach(b=>b.classList.toggle('sel',+b.dataset.id==S.ps));
 const box=$('segs'),segs=(S.seg||[]).filter(s=>s.stop>s.start);
 if(box.dataset.n!=segs.map(s=>s.id+':'+s.n+':'+s.start+':'+s.stop).join()){box.dataset.n=segs.map(s=>s.id+':'+s.n+':'+s.start+':'+s.stop).join();
  box.innerHTML=segs.map(s=>`<div class="sub" data-id="${s.id}"><h3>${s.n||('LEDs '+s.start+' to '+(s.stop-1))}</h3>
  <div class="row"><label>Power</label><div class="seg2"><button data-o="1">On</button><button data-o="0">Off</button></div></div>
  <div class="row"><label>Effect</label><select data-k="fx"></select></div>
  <div class="row"><label>Palette</label><select data-k="pal"></select></div>
  <div class="row"><label>Colour</label><input type="color" data-k="col"></div>
  <div class="row"><label>Speed</label><input type="range" min="0" max="255" data-k="sx"></div>
  <div class="row"><label>Intensity</label><input type="range" min="0" max="255" data-k="ix"></div>
  <div class="row"><label>Direction</label><div class="seg2"><button data-r="0">Forward</button><button data-r="1">Reverse</button></div></div></div>`).join('');
  box.querySelectorAll('[data-o]').forEach(b=>b.onclick=()=>send({seg:[{id:+b.closest('.sub').dataset.id,on:b.dataset.o=='1'}]}));
  box.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>send({seg:[{id:+b.closest('.sub').dataset.id,rev:b.dataset.r=='1'}]}));
  box.querySelectorAll('[data-k]').forEach(el=>el.addEventListener('input',()=>{const id=+el.closest('.sub').dataset.id,k=el.dataset.k;
   const v=k=='col'?[rgb(el.value)]:+el.value;later('s'+id+k,()=>send({seg:[{id,[k]:v}]}))}));
  box.querySelectorAll('[data-k=fx]').forEach(el=>el.innerHTML=opts(effects));box.querySelectorAll('[data-k=pal]').forEach(el=>el.innerHTML=opts(pals))}
 segs.forEach(s=>{const d=box.querySelector(`.sub[data-id="${s.id}"]`);if(!d)return;const q=k=>d.querySelector(`[data-k="${k}"]`);
  if(document.activeElement!=q('fx'))q('fx').value=s.fx;if(document.activeElement!=q('pal'))q('pal').value=s.pal;
  if(document.activeElement!=q('col'))q('col').value=hex(s.col&&s.col[0]);
  if(document.activeElement!=q('sx'))q('sx').value=s.sx;if(document.activeElement!=q('ix'))q('ix').value=s.ix;
  d.querySelectorAll('[data-o]').forEach(b=>b.classList.toggle('sel',(b.dataset.o=='1')==!!s.on));
  d.querySelectorAll('[data-r]').forEach(b=>b.classList.toggle('sel',(b.dataset.r=='1')==!!s.rev))})}
async function poll(){if(Date.now()-busy>800){try{S=await api('/json/state');draw()}catch(e){conn(false)}}setTimeout(poll,1000)}
async function loadPresets(){try{const p=await api('/presets.json');const ids=Object.keys(p).filter(k=>k!='0'&&p[k].n);
 $('ps').innerHTML=ids.map(k=>`<button data-id="${k}">${p[k].n}</button>`).join('');$('psNone').hidden=ids.length>0;
 $('ps').querySelectorAll('button').forEach(b=>b.onclick=()=>send({ps:+b.dataset.id}))}catch(e){$('psNone').hidden=false}}
$('mGo').onclick=()=>send({orbit:{on:'t'}});
$('mRpm').oninput=()=>{$('mRpmV').textContent=(+$('mRpm').value).toFixed(1)+' rpm';later('rpm',()=>send({orbit:{rpm:+$('mRpm').value}}))};
$('dF').onclick=()=>send({orbit:{rev:false}});$('dR').onclick=()=>send({orbit:{rev:true}});
$('lOn').onclick=()=>send({on:'t'});
$('lBri').oninput=()=>{$('lBriV').textContent=Math.round($('lBri').value/2.55)+'%';later('bri',()=>send({bri:+$('lBri').value}))};
(async()=>{try{[effects,pals]=await Promise.all([api('/json/eff'),api('/json/pal')])}catch(e){}loadPresets();poll()})();
</script></body></html>)orbitpage";
