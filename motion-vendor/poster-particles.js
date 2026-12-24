// screen.glb stores the curved surface as 168 x 96 quads in row-major order.
const screenColumns = 168;
const screenRows = 96;
let screenVertices;
async function loadScreenVertices() {
  const gltf = await new THREE.GLTFLoader().loadAsync('./motion-vendor/screen.glb');
  gltf.scene.updateMatrixWorld(true);
  const mesh = gltf.scene.getObjectByProperty('isMesh', true);
  const position = mesh.geometry.getAttribute('position');
  position.applyMatrix4(mesh.matrixWorld);
  mesh.geometry.dispose();
  mesh.material.dispose();
  if (position.count !== (screenColumns+1)*(screenRows+1)) throw new Error('Unexpected screen grid');
  return position.array;
}

// Interpolate the original surface in three dimensions for the chosen density.
function sampleScreen(vertices, grid, steps) {
  const samples = new Float32Array((grid.x+1)*(grid.y+1)*3);
  const stride = (screenColumns+1)*3;
  let offset = 0;
  for (let y=0; y<=grid.y; y++) {
    const row = Math.min(screenRows-1, Math.floor(y/steps));
    const v = y/steps-row;
    for (let x=0; x<=grid.x; x++) {
      const col = Math.min(screenColumns-1, Math.floor(x/steps));
      const u = x/steps-col;
      const start = row*stride+col*3;
      for (let i=start; i<start+3; i++) {
        const top = vertices[i]*(1-u)+vertices[i+3]*u;
        const bottom = vertices[i+stride]*(1-u)+vertices[i+stride+3]*u;
        samples[offset++] = top*(1-v)+bottom*v;
      }
    }
  }
  return samples;
}

// Both passes use the same landing time so detail appears beneath each grain.
const landingShader = `
  uniform vec2 uGrid;
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float firstArrival(vec2 cell) {
    vec2 p = cell/uGrid*2.0-1.0;
    float edge = smoothstep(.68,1.0,max(abs(p.x),abs(p.y)));
    float wave = .5 + .25*sin(8.0*p.x+4.0*p.y) + .25*sin(9.0*p.y-3.0*p.x);
    return .31 + .10*wave + .12*edge;
  }
  float landingTime(vec2 cell) {
    return firstArrival(cell) + .36*hash(cell+7.2);
  }
`;

function createScreenPoints(surface, poster, steps) {
  const grid = new THREE.Vector2(screenColumns*steps,screenRows*steps);
  const vertices = sampleScreen(surface,grid,steps);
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
      uSize:{value:1}, uScreen:{value:new THREE.Vector2(1,1)}, uGrid:{value:grid}
    },
    vertexShader: `
      uniform float uTime, uProgress, uSize;
      uniform vec2 uScreen;
      varying vec3 vColor;
      varying float vOpacity, vBlur;
      ${landingShader}
      void main() {
        vec2 cell = floor((position.xy*.5+.5)*uGrid+.5);
        float seed = hash(cell);
        float depth = hash(cell+31.2);
        float startZ = mix(-3.6,2.95,depth*depth);
        vec2 aperture = 1.0/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
        float distanceToPoster = -modelViewMatrix[3].z;
        // Distribute seeds through a volume, compensating for the camera frustum
        // so every depth starts near the same diffuse band on the screen.
        float angle = 6.2831853*hash(cell.yx+1.7);
        float bend = sin(3.0*angle+startZ*.83);
        angle += .17*bend + .11*sin(5.0*angle-startZ);
        vec2 direction = vec2(cos(angle),sin(angle));
        float spread = hash(cell+3.1)+hash(cell.yx+8.6)+hash(cell+15.4)-1.5;
        float radius = .74 + .50*spread + .09*bend;
        vec2 origin = direction*radius + position.xy*.13;
        vec3 start = vec3(origin*aperture*(distanceToPoster-startZ),startZ);
        vec3 target = vec3(position.xy*uScreen,0.0);
        float end = landingTime(cell);
        // Foreground specks cross the focal plane later than the main cloud.
        float foreground = smoothstep(.86,.98,depth);
        float delay = seed*.075 + foreground*end*(.12+.22*seed);
        float flight = clamp((uProgress-delay)/(end-delay),0.0,1.0);
        float arrival = mix(1.0-pow(1.0-flight,2.15),smoothstep(0.0,1.0,flight),foreground);
        float arc = 4.0*arrival*(1.0-arrival);
        vec3 point = mix(start,target,arrival);
        // Adjacent streams bend together. Parallax comes from the Z excursion
        // and perspective projection, while the camera and final pose stay fixed.
        vec2 tangent = vec2(-direction.y,direction.x);
        point.xy += arc*(tangent*(.44*bend+.18*(seed-.5)) + vec2(.095,-.032)*startZ);
        point.z += arc*(position.z + .52*sin(angle*2.0+startZ));
        float phase = seed*28.0+uTime*(1.9+depth);
        vec3 drift = vec3(sin(phase),cos(phase*1.37),sin(phase*.8));
        point += drift*vec3(.052,.052,.22)*(1.0-flight);
        gl_Position = projectionMatrix*modelViewMatrix*vec4(point,1.0);

        float perspective = distanceToPoster/gl_Position.w;
        float focus = 1.0-smoothstep(0.0,2.9,abs(point.z));
        vBlur = smoothstep(1.4,2.9,point.z);
        // Keep a soft footprint on low-DPI displays as distant grains cross pixels.
        float size = uSize*(.76+.46*seed)*perspective;
        gl_PointSize = max(2.8,size*(1.0+.16*vBlur));
        float coverage = min(1.0,size/2.8);
        float remainingGlow = 1.0-smoothstep(end+.03,end+.11,uProgress);
        float brightness = mix(.72,1.0,focus) * mix(.82,1.0,depth);
        // Preserve hue in the shadows and reserve headroom for overlapping grains.
        float peak = max(max(color.r,color.g),color.b);
        vColor = color*brightness*coverage*inversesqrt(.09+1.32*peak);
        vOpacity = mix(.70,1.0,arrival)*remainingGlow;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying float vOpacity, vBlur;
      void main(){
        vec2 uv = gl_PointCoord*2.0-1.0;
        float r2 = dot(uv,uv);
        float core = exp(-mix(11.0,5.0,vBlur)*r2);
        float glow = (.87*core+.13*exp(-4.0*r2))*(1.0-smoothstep(.58,1.0,r2));
        gl_FragColor = vec4(vColor,glow*vOpacity*(1.0-.65*vBlur));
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
    uniforms:{uPoster:{value:texture},uProgress:uniforms.uProgress,uScreen:uniforms.uScreen,uGrid:uniforms.uGrid},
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
        vec2 cell = floor(vUv*uGrid+.5);
        float radius = length(vUv*uGrid-cell);
        float start = landingTime(cell) + .04*radius;
        float detail = smoothstep(start-.025,start+.08,uProgress);
        // Light from adjacent grains fills the gaps before sharp detail arrives.
        float first = firstArrival(cell);
        float coverage = smoothstep(first,first+.42,uProgress);
        vec2 blur = vec2(2.5,2.5)/uGrid;
        vec3 diffused = .25*(texture2D(uPoster,vUv+blur).rgb +
                             texture2D(uPoster,vUv-blur).rgb +
                             texture2D(uPoster,vUv+vec2(blur.x,-blur.y)).rgb +
                             texture2D(uPoster,vUv+vec2(-blur.x,blur.y)).rgb);
        vec3 sharp = texture2D(uPoster,vUv).rgb;
        float opacity = mix(coverage,detail,.4-.3*coverage);
        gl_FragColor = vec4(mix(diffused,sharp,detail),opacity);
      }`
  });
  const layer = new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  layer.renderOrder = 1;
  return layer;
}

async function renderPosterParticles(dialog,image,signal) {
  const ratio = image.naturalWidth / image.naturalHeight;
  const poster = document.createElement('canvas');
  poster.className = 'resolved-poster';
  poster.width = Math.min(1600,image.naturalWidth);
  poster.height = Math.round(poster.width/ratio);
  const ctx = poster.getContext('2d');
  ctx.drawImage(image,0,0,poster.width,poster.height);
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
    const steps = Math.min(dialog.clientWidth,dialog.clientHeight*ratio) < 640 ? 2 : 3;
    points = createScreenPoints(vertices,poster,steps);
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
    uniforms.uSize.value=Math.max(1.95,width/260)*renderer.getPixelRatio();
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
