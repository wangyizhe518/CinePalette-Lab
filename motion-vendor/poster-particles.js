// Subdivide the screen once, sharing the midpoint of adjacent triangles.
let screenVertices;
async function loadScreenVertices() {
  const gltf = await new THREE.GLTFLoader().loadAsync('./motion-vendor/screen.glb');
  const vertices = [];
  const point = new THREE.Vector3();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(node => {
    if (!node.isMesh) return;
    const position = node.geometry.getAttribute('position');
    const base = vertices.length;
    for (let i=0; i<position.count; i++) {
      point.fromBufferAttribute(position,i).applyMatrix4(node.matrixWorld);
      vertices.push(point.x,point.y,point.z);
    }
    const indices = node.geometry.index.array;
    const edges = new Set();
    function midpoint(a,b) {
      const key = Math.min(a,b)*position.count + Math.max(a,b);
      if (edges.has(key)) return;
      edges.add(key);
      for (let axis=0; axis<3; axis++) {
        vertices.push((vertices[base+3*a+axis]+vertices[base+3*b+axis])*.5);
      }
    }
    for (let i=0; i<indices.length; i+=3) {
      const a=indices[i], b=indices[i+1], c=indices[i+2];
      midpoint(a,b);
      midpoint(b,c);
      midpoint(c,a);
    }
    node.geometry.dispose();
    node.material.dispose();
  });
  if (!vertices.length) throw new Error('Empty screen geometry');
  return new Float32Array(vertices);
}

// Each texel patch opens from its own particle's center once the point lands.
// The screen mesh spans 168 x 96 quads before subdivision.
const landingShader = `
  const vec2 grid = vec2(336.0,192.0);
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  // Spread individual landings from 0.76s to 1.82s. The last patch needs 0.18s.
  float landingTime(vec2 cell) { return .38 + .53*hash(cell+7.2); }
`;

function createScreenPoints(vertices, poster) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(vertices,3));
  const data = poster.getContext('2d').getImageData(0,0,poster.width,poster.height).data;
  const colors = new Float32Array(vertices.length);
  for (let i=0; i<vertices.length; i+=3) {
    const x = Math.round((vertices[i]+1)*.5*(poster.width-1));
    const y = Math.round((1-vertices[i+1])*.5*(poster.height-1));
    const index = (y*poster.width+x)*4;
    for (let c=0; c<3; c++) colors[i+c]=data[index+c]/255;
  }
  geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  const material = new THREE.ShaderMaterial({
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    uniforms: {
      uTime:{value:0}, uProgress:{value:0},
      uSize:{value:1}, uScreen:{value:new THREE.Vector2(1,1)}
    },
    vertexShader: `
      uniform float uTime, uProgress, uSize;
      uniform vec2 uScreen;
      varying vec3 vColor;
      varying float vOpacity;
      ${landingShader}
      void main() {
        vec2 cell = floor((position.xy*.5+.5)*grid+.5);
        float seed = hash(cell);
        // A diffuse cloud around 75% of the half-viewport, with no hard rim.
        float angle = 6.2831853*hash(cell.yx+1.7);
        vec2 direction = vec2(cos(angle),sin(angle));
        float spread = hash(cell+3.1)+hash(cell.yx+8.6)+hash(cell+15.4)-1.5;
        float radius = .75 + .51*spread + .09*sin(angle*3.0+.7) + .05*cos(angle*7.0);
        vec2 origin = direction*radius;
        float delay = seed*.09;
        float end = landingTime(cell);
        float flight = clamp((uProgress-delay)/(end-delay),0.0,1.0);
        float arrival = 1.0-pow(1.0-flight,1.85);
        vec4 clip = projectionMatrix*modelViewMatrix*vec4(position.xy*uScreen,0.0,1.0);
        clip.xy = mix(origin*clip.w,clip.xy,arrival);
        float phase = seed*18.0 + uTime*(1.6+seed);
        vec2 drift = vec2(sin(phase),cos(phase*1.3));
        float floating = 1.0-smoothstep(.88,1.0,arrival);
        clip.xy += drift*(.009+.045*(1.0-arrival))*floating*projectionMatrix[1][1];
        gl_Position = clip;
        gl_PointSize = uSize*(.68+.54*seed)*mix(.7,1.0,arrival);
        // Retire the glow as its patch fills in, including spill outside the frame.
        float remainingGlow = 1.0-smoothstep(end+.05,end+.09,uProgress);
        vColor = color;
        vOpacity = mix(.70,1.0,arrival)*remainingGlow;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying float vOpacity;
      void main(){
        vec2 uv = gl_PointCoord*2.0-1.0;
        float r2 = dot(uv,uv);
        float glow = (.85*exp(-9.0*r2)+.32*exp(-3.6*r2))*(1.0-smoothstep(.6,1.0,r2));
        gl_FragColor = vec4(vColor,min(glow,1.0)*vOpacity);
      }`
  });
  const points = new THREE.Points(geometry,material);
  points.frustumCulled = false;
  return points;
}

function createPosterLayer(poster, uniforms) {
  const texture = new THREE.CanvasTexture(poster);
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const material = new THREE.ShaderMaterial({
    transparent:true, depthTest:false, depthWrite:false,
    uniforms:{uPoster:{value:texture},uProgress:uniforms.uProgress,uScreen:uniforms.uScreen},
    vertexShader:`
      uniform vec2 uScreen;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position.xy*uScreen,0.0,1.0);
      }`,
    fragmentShader:`
      uniform sampler2D uPoster;
      uniform float uProgress;
      varying vec2 vUv;
      ${landingShader}
      void main() {
        vec2 cell = floor(vUv*grid+.5);
        float radius = length(vUv*grid-cell);
        float start = landingTime(cell) + .055*radius;
        float detail = smoothstep(start,start+.05,uProgress);
        gl_FragColor = vec4(texture2D(uPoster,vUv).rgb, detail);
      }`
  });
  const layer = new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  layer.renderOrder = 1;
  return layer;
}

async function renderPosterParticles(dialog,image,signal) {
  const ratio = image.naturalWidth>image.naturalHeight ? image.naturalWidth/image.naturalHeight : 16/9;
  const poster = document.createElement('canvas');
  poster.className = 'resolved-poster';
  poster.width = Math.min(1600,Math.round(image.naturalHeight*ratio));
  poster.height = Math.round(poster.width/ratio);
  const ctx = poster.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,poster.width,poster.height);
  const imageWidth = poster.height*image.naturalWidth/image.naturalHeight;
  ctx.drawImage(image,(poster.width-imageWidth)/2,0,imageWidth,poster.height);
  dialog.append(poster);
  let renderer, controls, points, layer;
  let scene, camera;
  let frame, timer;
  try {
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45,1,.1,50);
    camera.position.z = 4;
    screenVertices ||= loadScreenVertices().catch(error => {
      screenVertices = null;
      throw error;
    });
    const vertices = await screenVertices;
    if (signal.aborted) return;
    renderer = new THREE.WebGLRenderer({alpha:true,antialias:false});
    dialog.prepend(renderer.domElement);
    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enabled = false;
    points = createScreenPoints(vertices,poster);
    layer = createPosterLayer(poster,points.material.uniforms);
    scene.add(points,layer);
    renderer.compile(scene,camera);
  } catch {
    // A static crossfade still uses the selected artwork if WebGL is unavailable.
    controls?.dispose();
    renderer?.dispose();
    renderer?.domElement.remove();
    renderer = null;
  }
  if (signal.aborted) return;
  function resize() {
    const w=dialog.clientWidth, h=dialog.clientHeight;
    const width=Math.min(w*.84,h*.68*ratio,760);
    poster.style.width=width+'px';
    poster.style.height=width/ratio+'px';
    poster.style.margin='auto';
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    const halfWidth = width/h*4*Math.tan(Math.PI/8);
    const uniforms=points.material.uniforms;
    uniforms.uScreen.value.set(halfWidth,halfWidth/ratio);
    uniforms.uSize.value=Math.max(2.3,width/158)*renderer.getPixelRatio();
  }
  resize();
  window.addEventListener('resize',resize,{signal});
  const ease = (t,start,end) => {
    const x = Math.min(1, Math.max(0, (t-start)/(end-start)));
    return x*x*(3-2*x);
  };
  try {
    await new Promise(resolve => {
      signal.addEventListener('abort',resolve,{once:true});
      let started;
      function animate() {
        // The first RAF timestamp can predate shader setup on a cold start.
        const now = performance.now();
        started ??= now;
        const t=Math.min(1,(now-started)/2000);
        if (renderer) {
          const uniforms=points.material.uniforms;
          uniforms.uTime.value=t*2;
          uniforms.uProgress.value=t;
          renderer.render(scene,camera);
        } else {
          poster.style.opacity=ease(t,0,.85);
        }
        if (t<1) frame=requestAnimationFrame(animate);
        else timer=setTimeout(resolve,500);
      }
      frame=requestAnimationFrame(animate);
    });
  } finally {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    controls?.dispose();
    points?.geometry.dispose();
    points?.material.dispose();
    layer?.geometry.dispose();
    layer?.material.uniforms.uPoster.value.dispose();
    layer?.material.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
}
