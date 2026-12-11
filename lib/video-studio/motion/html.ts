// Motion engine: turns a MotionPlan into one self-contained page that draws the video.
// The page exposes window.setT(seconds) and window.TOTAL. The renderer calls setT for every frame,
// takes a picture, and ffmpeg joins the pictures. A real browser draws the text, so Malayalam,
// Hindi, Tamil and Arabic come out joined and in the right direction.
import type { MotionPlan, PaletteId } from "./plan.ts";
import { planSeconds } from "./plan.ts";

export const PALETTE_COLORS: Record<PaletteId, { bg: string; ink: string; accent: string; dark: string; soft: string; card: string }> = {
  warm: { bg: "#f6efe4", ink: "#1d1a16", accent: "#ff4b1f", dark: "#1d1a16", soft: "#4a4238", card: "#ffffff" },
  midnight: { bg: "#0f172a", ink: "#f8fafc", accent: "#38bdf8", dark: "#020617", soft: "#cbd5e1", card: "#1e293b" },
  fresh: { bg: "#ecfdf5", ink: "#052e2b", accent: "#059669", dark: "#064e3b", soft: "#2f5d55", card: "#ffffff" },
  bold: { bg: "#fde047", ink: "#111111", accent: "#e11d48", dark: "#111111", soft: "#3b3b3b", card: "#ffffff" },
  royal: { bg: "#f5f3ff", ink: "#1e1b4b", accent: "#7c3aed", dark: "#1e1b4b", soft: "#4c4a7a", card: "#ffffff" },
};

// Small line icons. Plain shapes, drawn in the ink and accent colours.
const ICON_SVG: Record<string, string> = {
  calculator: '<rect x="18" y="8" width="64" height="84" rx="10" fill="none" stroke="INK" stroke-width="6"/><rect x="28" y="18" width="44" height="20" rx="4" fill="ACC"/><g fill="INK"><circle cx="34" cy="56" r="5"/><circle cx="50" cy="56" r="5"/><circle cx="66" cy="56" r="5"/><circle cx="34" cy="74" r="5"/><circle cx="50" cy="74" r="5"/><circle cx="66" cy="74" r="5"/></g>',
  document: '<path d="M22 6h40l18 18v70H22z" fill="none" stroke="INK" stroke-width="6" stroke-linejoin="round"/><path d="M62 6v18h18" fill="none" stroke="INK" stroke-width="6"/><g stroke="ACC" stroke-width="6" stroke-linecap="round"><path d="M34 46h32"/><path d="M34 60h32"/></g><path d="M34 78l8 8 18-18" fill="none" stroke="INK" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>',
  pin: '<path d="M50 94C28 66 20 52 20 38a30 30 0 0 1 60 0c0 14-8 28-30 56z" fill="none" stroke="INK" stroke-width="6" stroke-linejoin="round"/><circle cx="50" cy="38" r="11" fill="ACC"/>',
  star: '<path d="M50 8l12 28 30 3-23 20 7 30-26-16-26 16 7-30L8 39l30-3z" fill="ACC" stroke="INK" stroke-width="6" stroke-linejoin="round"/>',
  heart: '<path d="M50 88C20 64 10 48 10 32a22 22 0 0 1 40-12 22 22 0 0 1 40 12c0 16-10 32-40 56z" fill="ACC" stroke="INK" stroke-width="6" stroke-linejoin="round"/>',
  clock: '<circle cx="50" cy="50" r="40" fill="none" stroke="INK" stroke-width="6"/><path d="M50 24v28l18 10" fill="none" stroke="ACC" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
  check: '<circle cx="50" cy="50" r="40" fill="ACC"/><path d="M30 52l14 14 28-30" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>',
  bag: '<path d="M20 34h60l6 56H14z" fill="none" stroke="INK" stroke-width="6" stroke-linejoin="round"/><path d="M34 44V28a16 16 0 0 1 32 0v16" fill="none" stroke="ACC" stroke-width="7" stroke-linecap="round"/>',
  phone: '<rect x="28" y="6" width="44" height="88" rx="10" fill="none" stroke="INK" stroke-width="6"/><circle cx="50" cy="80" r="5" fill="ACC"/><path d="M40 20h20" stroke="INK" stroke-width="5" stroke-linecap="round"/>',
  sparkle: '<path d="M50 6l8 30 30 8-30 8-8 30-8-30-30-8 30-8z" fill="ACC" stroke="INK" stroke-width="5" stroke-linejoin="round"/><circle cx="80" cy="20" r="6" fill="INK"/>',
};

const FONTS = '"Noto Sans Malayalam","Noto Sans Devanagari","Noto Sans Tamil","Noto Sans Arabic","Noto Sans","FreeSans","DejaVu Sans",sans-serif';

const RUNTIME = String.raw`
var P=window.PLAN,C=window.COLORS,ICONS=window.ICONS,W=1080,H=1920,TR=['fade','slide','up','zoom','slide','fade'];
var ease=function(x){return 1-Math.pow(1-x,3)};
var back=function(x){var c=1.9;return 1+(c+1)*Math.pow(x-1,3)+c*Math.pow(x-1,2)};
var cl=function(x){return Math.min(1,Math.max(0,x))};
var seg=function(t,a,b){return cl((t-a)/(b-a))};
var esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
var ACC=P.accent||C.accent;
var root=document.getElementById("root");
document.documentElement.dir=P.rtl?"rtl":"ltr";
function words(text,cls,size){return String(text||"").split(" ").filter(Boolean).map(function(w){return '<span class="'+cls+'" style="display:inline-block;margin:0 '+Math.round(size*0.12)+'px">'+esc(w)+'</span>'}).join("")}
function icon(name){var s=ICONS[name]||ICONS.sparkle;return '<svg viewBox="0 0 100 100" width="300" height="300">'+s.split("INK").join(C.ink).split("ACC").join(ACC)+'</svg>'}
function pic(s,cls){return s.image?'<div class="pic '+(cls||'')+'"><img src="'+s.image+'"></div>':''}
var starts=[],acc=0;
P.scenes.forEach(function(s,i){starts.push(acc);acc+=s.seconds});
window.TOTAL=acc;
var dark=function(s){return s.type==="outro"||s.type==="offer"};
var els=P.scenes.map(function(s,i){
  var d=document.createElement("div");d.className="scene";
  var bg=dark(s)?C.dark:C.bg,ink=dark(s)?"#ffffff":C.ink,soft=dark(s)?"#d8d2c8":C.soft;
  d.style.background=bg;d.style.color=ink;var h="";
  var hs=s.heading&&s.heading.length>34?76:s.heading&&s.heading.length>20?88:100;
  var im=!!s.image,bigSz=function(n){return im?Math.round(n*0.55):n};
  if(im)hs=Math.round(hs*0.88);
  if(s.type==="title"){
    h=pic(s)+'<div class="k" style="color:'+ACC+'">'+esc(s.kicker)+'</div>'
     +(s.big?'<div class="big" style="font-size:'+bigSz(300)+'px;color:'+ACC+'">'+esc(s.big)+'</div>':'')
     +'<div class="hd" style="font-size:'+(im?hs:(s.big?110:130))+'px">'+words(s.heading,"w",hs)+'</div>'
     +(s.body?'<div class="bd" style="color:'+soft+'">'+esc(s.body)+'</div>':'');
  }else if(s.type==="tip"){
    h=(s.n?'<div class="badge" style="background:'+ACC+'">'+esc(s.n)+'</div>':'')
     +'<div class="card" style="'+(s.n?'':'margin-top:0;')+'background:'+C.card+';border-color:'+C.ink+';box-shadow:16px 16px 0 '+C.ink+'">'
     +(im?pic(s,'inpic'):'<div class="ic">'+icon(s.icon)+'</div>')
     +'<div class="hd" style="font-size:'+hs+'px;color:'+C.ink+'">'+words(s.heading,"w",hs)+'</div>'
     +'<div class="ul" style="background:'+ACC+'"></div>'
     +'<div class="bd" style="color:'+C.soft+'">'+esc(s.body)+'</div></div>';
  }else if(s.type==="offer"){
    h=pic(s,'short')+'<div class="k" style="color:'+ACC+'">'+esc(s.kicker)+'</div>'
     +'<div class="big" style="font-size:'+bigSz(330)+'px;color:'+ACC+'">'+esc(s.big||"")+'</div>'
     +'<div class="hd" style="font-size:'+hs+'px">'+words(s.heading,"w",hs)+'</div>'
     +(s.body?'<div class="bd" style="color:'+soft+'">'+esc(s.body)+'</div>':'')
     +(s.cta?'<div class="pill" style="background:'+ACC+';border-color:'+ACC+'">'+esc(s.cta)+'</div>':'');
  }else if(s.type==="quote"){
    h=pic(s,'short')+'<div class="q" style="color:'+ACC+'">&ldquo;</div>'
     +'<div class="hd" style="font-size:'+Math.min(hs,92)+'px;font-weight:700">'+words(s.heading,"w",hs)+'</div>'
     +(s.body?'<div class="bd" style="color:'+soft+';margin-top:50px">&mdash; '+esc(s.body)+'</div>':'');
  }else if(s.type==="stat"){
    h=pic(s,'short')+'<div class="k" style="color:'+ACC+'">'+esc(s.kicker)+'</div>'
     +'<div class="big stat" style="font-size:'+bigSz(340)+'px;color:'+ACC+'">'+esc(s.big||"")+'</div>'
     +'<div class="hd" style="font-size:'+hs+'px">'+words(s.heading,"w",hs)+'</div>'
     +(s.body?'<div class="bd" style="color:'+soft+'">'+esc(s.body)+'</div>':'');
  }else{
    h=pic(s,'short')+'<div class="hd" style="font-size:'+Math.min(hs,96)+'px">'+words(s.heading,"w",hs)+'</div>'
     +(s.brand?'<div class="pill brand" style="border-color:#fff">'+esc(s.brand)+'</div>':'')
     +(s.cta?'<div class="bd" style="color:'+soft+';margin-top:60px">'+esc(s.cta)+'</div>':'');
  }
  d.innerHTML=h;
  if(s.say){var cw=String(s.say).split(/\s+/).filter(Boolean),n=cw.length,base=0.25,span=Math.max(0.5,s.seconds-base-0.5),st=[];
    var tot=cw.reduce(function(a,w){return a+w.length+2},0),run=0;
    cw.forEach(function(w,j){st.push(base+span*run/tot);run+=w.length+2});
    if(s.wordStarts&&s.wordStarts.length===n)st=s.wordStarts.map(Number);
    var chunks=[],cur=[],len=0;
    cw.forEach(function(w,j){cur.push(j);len+=w.length+1;if(len>=20||cur.length>=4||j===n-1){chunks.push(cur);cur=[];len=0}});
    s._caps=chunks.map(function(ids,ci){
      var el=document.createElement("div");el.className="cap";
      el.innerHTML='<div class="capin">'+ids.map(function(j){return '<span class="cw">'+esc(cw[j])+'</span>'}).join(" ")+'</div>';
      d.appendChild(el);
      var t0=st[ids[0]],t1=ci<chunks.length-1?st[chunks[ci+1][0]]:s.seconds-0.15;
      return {el:el,t0:t0,t1:t1,words:ids.map(function(j,k){return {el:el.querySelectorAll(".cw")[k],a:st[j],b:k<ids.length-1?st[ids[k+1]]:t1}})};
    });
    d.className+=" hascap";
  }
  root.appendChild(d);return d;
});
var bar=document.getElementById("bar");bar.style.background=ACC;
function pick(e,sel){return Array.prototype.slice.call(e.querySelectorAll(sel))}
function countUp(el,txt,p){var m=String(txt).match(/^(\D*)(\d[\d,.]*)(.*)$/);if(!m){return}var raw=m[2].replace(/,/g,""),v=parseFloat(raw);if(isNaN(v))return;var dec=(raw.split(".")[1]||"").length;el.textContent=m[1]+(v*p).toFixed(dec)+m[3]}
window.setT=function(t){
  bar.style.width=(Math.min(t,window.TOTAL)/window.TOTAL*W)+"px";
  P.scenes.forEach(function(s,i){
    var st=starts[i],en=st+s.seconds,e=els[i],last=i===P.scenes.length-1;
    if(t<st-0.01||(!last&&t>en+0.6)){e.style.opacity=0;return}
    var lt=t-st;
    var kind=i===0?"none":TR[i%TR.length],ta=ease(seg(t,st,st+0.5)),dir=P.rtl?-1:1;
    e.style.opacity=kind==="fade"||kind==="zoom"?ta:1;
    e.style.transform=kind==="slide"?"translateX("+((1-ta)*W*dir)+"px)":kind==="up"?"translateY("+((1-ta)*H)+"px)":kind==="zoom"?"scale("+(1.18-0.18*ta)+")":"none";
    (s._caps||[]).forEach(function(c){var on=lt>=c.t0&&lt<c.t1,q=back(seg(lt,c.t0,c.t0+0.25));c.el.style.opacity=on?1:0;c.el.style.transform="translateY("+((1-q)*40)+"px) scale("+(0.9+0.1*q)+")";
      c.words.forEach(function(w){var act=lt>=w.a&&lt<w.b;w.el.style.color=act?ACC:"#ffffff";w.el.style.transform=act?"scale(1.14)":"scale(1)"})});
    pick(e,".k").forEach(function(k){var a=ease(seg(lt,0,0.45));k.style.opacity=a;k.style.transform="translateY("+((1-a)*-40)+"px)"});
    pick(e,".big").forEach(function(b){var a=back(seg(lt,0.1,0.75));b.style.transform="scale("+(0.4+0.6*a)+")";b.style.opacity=seg(lt,0.1,0.3);
      if(s.type==="offer")b.style.transform+=" scale("+(1+0.03*Math.sin(lt*5))+")";
      if(b.classList.contains("stat"))countUp(b,s.big,ease(seg(lt,0.2,1.6)))});
    pick(e,".pic").forEach(function(c){var a=back(seg(lt,0.05,0.7));c.style.transform="translateY("+((1-a)*120+Math.sin(lt*2)*8)+"px) scale("+(0.85+0.15*a)+")";c.style.opacity=seg(lt,0.05,0.3);
      var im=c.firstChild;if(im)im.style.transform="scale("+(1.04+0.1*(lt/s.seconds))+") translate("+(Math.sin(lt*0.7)*10)+"px,"+(Math.cos(lt*0.6)*8)+"px)"});
    pick(e,".badge").forEach(function(b){b.style.transform="scale("+back(seg(lt,0,0.6))+")"});
    pick(e,".card").forEach(function(c){var a=ease(seg(lt,0.25,0.85));c.style.transform="translateY("+((1-a)*260)+"px)";c.style.opacity=a});
    pick(e,".ic").forEach(function(c){c.style.transform="translateY("+(Math.sin(lt*5)*10)+"px) rotate("+(Math.sin(lt*3)*3)+"deg) scale("+(1+0.05*Math.sin(lt*6))+")"});
    pick(e,".w").forEach(function(w,j){var a0=0.6+0.15*j,q=back(seg(lt,a0,a0+0.4));w.style.opacity=seg(lt,a0,a0+0.15);w.style.transform="translateY("+((1-q)*60)+"px) scale("+(0.7+0.3*q)+")"});
    pick(e,".ul").forEach(function(u){u.style.width=(ease(seg(lt,1.3,1.9))*420)+"px"});
    pick(e,".bd").forEach(function(b){var a=ease(seg(lt,1.7,2.2));b.style.opacity=a;b.style.transform="translateY("+((1-a)*30)+"px)"});
    pick(e,".q").forEach(function(q){var a=back(seg(lt,0,0.6));q.style.transform="scale("+a+")";q.style.opacity=seg(lt,0,0.2)});
    pick(e,".pill").forEach(function(p){var a=back(seg(lt,Math.min(1.5,s.seconds-1),Math.min(2.1,s.seconds-0.4)));p.style.transform="scale("+a+")";p.style.opacity=seg(lt,Math.min(1.5,s.seconds-1),Math.min(1.8,s.seconds-0.7))});
  });
};
setT(0);
`;

const CSS = (fontStack: string) => `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1920px;overflow:hidden;font-family:${fontStack}}
#root{position:absolute;inset:0}
.scene{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 70px}
.k{font-size:56px;font-weight:700;letter-spacing:2px;margin-bottom:40px;line-height:1.3}
.big{font-weight:800;line-height:1.05;margin-bottom:30px}
.hd{font-weight:800;line-height:1.2}
.bd{font-size:54px;line-height:1.4;font-weight:500;margin-top:30px;max-width:900px}
.badge{width:260px;height:260px;border-radius:50%;color:#fff;font-size:170px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 24px 0 #1d1a16;margin-bottom:90px}
.card{border:6px solid;border-radius:48px;padding:70px 60px;width:920px;display:flex;flex-direction:column;align-items:center}
.ic{margin-bottom:34px}
.pic{width:880px;height:820px;border-radius:56px;overflow:hidden;margin-bottom:56px;background:#0001;box-shadow:0 30px 60px #0003}
.pic.short{height:640px}
.pic.inpic{width:760px;height:560px;margin-bottom:30px;box-shadow:none;border-radius:36px}
.pic img{width:100%;height:100%;object-fit:cover;display:block}
.ul{height:12px;width:0;border-radius:6px;margin:18px 0 10px}
.pill{margin-top:80px;font-size:60px;font-weight:700;color:#fff;border:5px solid #fff;border-radius:60px;padding:26px 70px}
.q{font-size:420px;line-height:0.7;font-weight:800;height:200px}
#bar{position:absolute;left:0;top:0;height:14px;width:0;z-index:99}
.scene.hascap{padding-bottom:330px}
.cap{position:absolute;left:50px;right:50px;bottom:150px;display:flex;justify-content:center;opacity:0}
.capin{background:rgba(10,10,14,0.78);border-radius:44px;padding:30px 46px;font-size:68px;font-weight:800;line-height:1.3;color:#fff;max-width:980px;text-align:center}
.cw{display:inline-block;margin:0 8px}
`;

export function buildMotionHtml(plan: MotionPlan): string {
  const colors = PALETTE_COLORS[plan.palette];
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, " ");
  return `<!doctype html><html lang="${plan.language}"><head><meta charset="utf-8"><style>${CSS(FONTS)}</style></head><body>
<div id="root"></div><div id="bar"></div>
<script>window.PLAN=${json(plan)};window.COLORS=${json(colors)};window.ICONS=${json(ICON_SVG)};</script>
<script>${RUNTIME}</script></body></html>`;
}

export { planSeconds };
