// @ts-nocheck -- ported as-is from the design handoff (breakwater-design-handoff/src/lib/glassX.js).
// Glass layered-X hero (WebGL1, no deps). mountGlassX(canvas, scrollHost, onProgress) -> { stop }
function bwCore(cv, host, onP = null) {
  var gl = null;
  try { gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false }); } catch (e) {}
  if (!gl) return { stop: function () {} };
  var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  var FS = [
    'precision highp float;',
    'uniform vec2 uRes;uniform float uT;uniform vec3 uAc;uniform float uZoom;uniform vec2 uM;uniform float uLight;uniform float uSpin;',
    'mat3 rY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}',
    'mat3 rX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}',
    'float pulse(){float s=.5+.5*sin(uT*2.1);return s*s;}',
    'mat3 R(){return rY(.55*sin(uT*.42)+uM.x*.5+uSpin*2.6)*rX(.16+uM.y*.22+uSpin*.7);}',
    'float b2(vec2 p,vec2 b){vec2 d=abs(p)-b;return length(max(d,0.))+min(max(d.x,d.y),0.);}',
    'const float H=.15;',
    'float map(vec3 p){p=R()*p;p/=1.+.02*pulse();',
    ' vec2 a=vec2(p.x+p.y,p.y-p.x)*.7071;',
    ' float dx=min(b2(a,vec2(1.3,.19)),b2(a.yx,vec2(1.3,.19)));',
    ' vec2 w=vec2(dx,abs(p.z)-.24);float dX=min(max(w.x,w.y),0.)+length(max(w,0.))-.03;',
    ' float yy=p.y+20.*H;float m=yy-floor(yy/H)*H-H*.5;float dS=abs(m)-(H*.5-.026);',
    ' return max(dX,dS);}',
    'vec3 nor(vec3 p){vec2 e=vec2(.0015,0.);return normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));}',
    'vec3 env(vec3 d){',
    ' vec3 c=uLight>.5?mix(vec3(.42,.46,.5),vec3(.95,.97,.98),smoothstep(-.4,.9,d.y)):mix(vec3(.03,.04,.05),vec3(.16,.19,.22),smoothstep(-.3,.9,d.y))+uAc*.05;',
    ' float s1=smoothstep(.72,.96,d.y)*smoothstep(.65,.15,abs(d.x));',
    ' float s2=smoothstep(.62,.9,dot(d,normalize(vec3(-.85,.35,.45))));',
    ' float s3=smoothstep(.7,.95,dot(d,normalize(vec3(.9,.15,-.35))));',
    ' float s4=smoothstep(.7,.97,dot(d,normalize(vec3(.3,-.2,.95))));',
    ' return c+vec3(1.)*s1*3.+vec3(1.)*s2*1.8+uAc*s3*3.+vec3(1.)*s4*.9;}',
    'void main(){vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
    ' vec3 ro=vec3(0.,.05,uZoom);vec3 rd=normalize(vec3(uv,-1.55));vec3 L=normalize(vec3(-.45,.85,.35));',
    ' float t=0.,g=0.,hit=0.;float pu=pulse();',
    ' for(int i=0;i<130;i++){vec3 q=ro+rd*t;float d=map(q);g+=exp(-max(d,0.)*10.)*.008;if(d<.001){hit=1.;break;}t+=d*.9;if(t>14.)break;}',
    ' vec3 col=vec3(0.);float a=0.;',
    ' if(hit>.5){vec3 p=ro+rd*t;vec3 n=nor(p);vec3 v=-rd;',
    '  float fr=.04+.96*pow(1.-max(dot(n,v),0.),5.);',
    '  vec3 refl=env(reflect(rd,n));',
    '  vec3 rdi=refract(rd,n,1./1.45);vec3 q=p-n*.004;float th=0.;',
    '  for(int i=0;i<40;i++){float d=-map(q);if(d<.002&&i>0)break;float st=max(d,.012);q+=rdi*st;th+=st;}',
    '  vec3 n2=nor(q);vec3 rdo=refract(rdi,-n2,1.45);if(dot(rdo,rdo)<.01)rdo=reflect(rdi,-n2);',
    '  vec3 tint=exp(-th*(vec3(1.)-uAc)*2.2);',
    '  vec3 tr=env(rdo)*tint+uAc*(1.-exp(-th*1.8))*(uLight>.5?.12:.45);',
    '  col=mix(tr,refl,fr);',
    '  float sp=pow(max(dot(reflect(-L,n),v),0.),140.);col+=vec3(1.)*sp*2.5;',
    '  float ao=0.;for(int i=1;i<5;i++){float h=.03*float(i);ao+=(h-map(p+n*h))*(1./float(i));}col*=clamp(1.-ao*4.,.3,1.);',
    '  vec3 lp=R()*p;float id=floor((lp.y+20.*H)/H);float wv=12.+fract(uT*.42)*17.;float bands=exp(-(id-wv)*(id-wv)*.5);',
    '  col+=uAc*bands*(.9+.6*pu)+uAc*pu*.06;',
    '  col=1.-exp(-col*1.25);a=1.;}',
    ' if(hit<.5&&rd.y<0.){float ft=(-1.3-ro.y)/rd.y;vec3 fp=ro+rd*ft;float r=length(fp.xz);',
    '  float sh=1.;float st=.05;for(int i=0;i<28;i++){float h=map(fp+L*st);sh=min(sh,10.*h/st);st+=clamp(h,.03,.25);if(sh<.01||st>4.)break;}',
    '  float fade=exp(-r*r*.35)*smoothstep(-.5,-.28,uv.y);',
    '  float gl2=exp(-r*r*1.1)*(.18+.35*pu)*fade;float sa=(1.-clamp(sh,0.,1.))*(uLight>.5?.4:.65)*fade;',
    '  float ga=clamp(g*(.4+.5*pu)+gl2,0.,.85);a=ga+sa*(1.-ga);col=uAc*ga;}',
    ' else if(hit<.5){a=clamp(g*(.4+.5*pu),0.,.85);col=uAc*a;}',
    ' gl_FragColor=vec4(col,a);}'
  ].join('\n');
  function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.log('bwCore shader: ' + gl.getShaderInfoLog(s)); } return s; }
  var pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
  var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  var U = {}; ['uRes', 'uT', 'uAc', 'uZoom', 'uM', 'uLight', 'uSpin'].forEach(function (n) { U[n] = gl.getUniformLocation(pr, n); });
  var reduce = false; try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  var alive = true, visible = true, raf = 0, t0 = performance.now(), mx = 0, my = 0, sx = 0, sy = 0, last = 0, lastP = -1;
  function hex(s) { s = (s || '').trim(); if (s[0] !== '#') return [0.18, 0.83, 0.75]; return [parseInt(s.substr(1, 2), 16) / 255, parseInt(s.substr(3, 2), 16) / 255, parseInt(s.substr(5, 2), 16) / 255]; }
  function onMove(e) { mx = (e.clientX / window.innerWidth) * 2 - 1; my = (e.clientY / window.innerHeight) * 2 - 1; }
  window.addEventListener('mousemove', onMove, { passive: true });
  var io = null; try { io = new IntersectionObserver(function (e) { visible = e[0].isIntersecting; }); io.observe(cv); } catch (e) {}
  function prog() {
    if (!host || reduce) return 0;
    var r = host.getBoundingClientRect(), pin = cv.parentElement ? cv.parentElement.clientHeight : r.height;
    // A normal-flow hero has no pinned travel; animate over its own height
    // instead of jumping straight to maximum zoom after one pixel of scroll.
    var travel = r.height > pin + 1 ? r.height - pin : r.height;
    return Math.min(1, Math.max(0, -r.top / Math.max(1, travel)));
  }
  function draw(now) {
    var cw = cv.clientWidth, ch = cv.clientHeight; if (!cw || !ch) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5), k = Math.min(dpr, Math.sqrt(1100000 / (cw * ch)));
    var w = Math.round(cw * k), h = Math.round(ch * k);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    gl.viewport(0, 0, w, h);
    var cs = getComputedStyle(cv), ac = hex(cs.getPropertyValue('--ac')), bg = hex(cs.getPropertyValue('--bg'));
    var p = prog(), e = p * p * (3 - 2 * p);
    if (onP && p !== lastP) { lastP = p; onP(p); }
    sx += (mx - sx) * 0.05; sy += (my - sy) * 0.05;
    gl.uniform2f(U.uRes, w, h); gl.uniform1f(U.uT, reduce ? 1.2 : (now - t0) / 1000); gl.uniform3f(U.uAc, ac[0], ac[1], ac[2]);
    // Preserve breathing room on tall phone canvases as well as wide screens.
    var fit = Math.max(1, ch / cw);
    gl.uniform1f(U.uZoom, (5.2 - 3.5 * e) * fit); gl.uniform2f(U.uM, reduce ? 0 : sx, reduce ? 0 : sy);
    gl.uniform1f(U.uLight, (bg[0] + bg[1] + bg[2]) > 1.5 ? 1 : 0); gl.uniform1f(U.uSpin, e);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function loop(now) { if (!alive) return; raf = requestAnimationFrame(loop); if (!visible || now - last < 16) return; last = now; draw(now); }
  var mo = null;
  function onResize() { if (reduce) draw(0); }
  window.addEventListener('resize', onResize, { passive: true });
  if (reduce) { draw(0); try { mo = new MutationObserver(function () { draw(0); }); mo.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['class'] }); } catch (e) {} }
  else raf = requestAnimationFrame(loop);
  return { stop: function () { alive = false; cancelAnimationFrame(raf); window.removeEventListener('mousemove', onMove); window.removeEventListener('resize', onResize); if (io) io.disconnect(); if (mo) mo.disconnect(); } };
}

export { bwCore as mountGlassX };
