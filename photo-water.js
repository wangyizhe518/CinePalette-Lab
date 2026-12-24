// Project the surface straight onto the glass. Both axes use the same pixel scale.
function createPhotoWater(slot, image) {
  const panel = slot.closest('.photo-area');
  const travelTime = 1.6;
  const duration = travelTime + .46;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 3);
  camera.position.z = 1;
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({alpha:true, antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.className = 'photo-water';
  canvas.setAttribute('aria-hidden', 'true');

  const texture = new THREE.Texture(image);
  texture.needsUpdate = true;
  const viewport = new THREE.Vector2();
  const origin = new THREE.Vector2();
  const preview = new THREE.Vector4();
  let cornerRadius;
  function measure() {
    const width = panel.clientWidth - 2;
    const height = panel.clientHeight - 2;
    if (width <= 0 || height <= 0) return;
    if (viewport.x !== width || viewport.y !== height) {
      viewport.set(width, height);
      renderer.setSize(width, height, false);
    }
    const left = slot.offsetLeft - 1;
    const top = slot.offsetTop - 1;
    const center = left + slot.clientWidth / 2;
    origin.set(center, top + slot.clientHeight * .63);
    const farX = Math.max(origin.x, width - origin.x);
    const farY = Math.max(origin.y, height - origin.y);
    cornerRadius = Math.hypot(farX, farY) / (width / 2);
    const fit = Math.min(slot.clientWidth / image.naturalWidth, slot.clientHeight / image.naturalHeight);
    preview.set(center, top + slot.clientHeight / 2, image.naturalWidth * fit, image.naturalHeight * fit);
  }
  measure();
  const uniforms = {
    uTime: {value:-1},
    uRadius: {value:0},
    uFade: {value:1},
    uReveal: {value:0},
    uOrigin: {value:origin},
    uPreview: {value:preview},
    uCard: {value:new THREE.Vector4(0,0,1,1)},
    uPhoto: {value:texture},
    uViewport: {value:viewport}
  };
  const liquid = new THREE.ShaderMaterial({
    uniforms, transparent:true, extensions:{derivatives:true},
    vertexShader: `
      uniform float uTime, uRadius;
      uniform vec2 uViewport, uOrigin;
      uniform vec4 uCard;
      varying vec3 vPosition, vNormal;
      varying vec2 vPixel;

      float bell(float d, float width) {
        float x = d / width;
        return exp(-x*x);
      }

      float surface(vec2 p) {
        if (uTime < 0.0) return 0.0;
        float t = uTime;
        // The short dent follows the edge, but the travelling wave starts at its midpoint.
        float edge = uCard.z / uViewport.x;
        float contact = length(vec2(max(0.0, abs(p.x) - edge), p.y));
        float d = length(p);
        float spread = smoothstep(.03, .38, d);
        d += spread * (.005*sin(11.0*p.x+7.0*p.y+2.6*t)
                     + .003*cos(18.0*p.y-9.0*p.x-3.1*t));
        float front = d - uRadius;
        float width = .029 + .018*uRadius;
        float dent = -.017 * bell(contact, .048) * bell(t, .095);
        float wave = bell(front, width) - .57*bell(front+1.42*width, width);

        // Dispersion stretches the leading crest and packs smaller waves into its wake.
        float lag = max(0., -front) / (.095 + .055*uRadius);
        float phase = 6.2831853 * lag * (.83 + .115*lag);
        float envelope = smoothstep(.38,.93,lag) * (1.-smoothstep(3.4,4.45,lag));
        float wake = envelope * exp(-.59*lag) * cos(phase);
        // Wavelets from the two corners interfere beneath the broad circular front.
        vec2 tip = vec2(edge, 0.);
        float left = length(p+tip) - .83*uRadius;
        float right = length(p-tip) - .88*uRadius;
        float crossing = bell(left,.135)*cos(77.*left) + bell(right,.115)*cos(92.*right);
        wave += .84*wake*smoothstep(.0,.065,d) + .088*crossing*exp(-.95*t);
        float energy = .013 * exp(-.59*t) * smoothstep(-.018, .07, t);
        return dent * smoothstep(-.007, .013, t) + wave * energy;
      }
      void main() {
        vPixel = vec2(uv.x, 1.0-uv.y) * uViewport;
        vec2 p = (vPixel - uOrigin) / (.5*uViewport.x);
        vec2 dx = vec2(.004, 0.0);
        vec2 dz = dx.yx;
        vPosition = vec3(p.x, surface(p), p.y);
        vNormal = normalize(vec3(surface(p-dx)-surface(p+dx), .008,
                                 surface(p-dz)-surface(p+dz)));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, vPosition.y, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime, uReveal, uFade;
      uniform vec2 uViewport, uOrigin;
      uniform vec4 uPreview, uCard;
      uniform sampler2D uPhoto;
      varying vec3 vPosition, vNormal;
      varying vec2 vPixel;

      // Sample the image either side of the contact line as it slips below.
      vec4 cardAt(vec2 pixel) {
        vec2 uv = (pixel-uCard.xy)/uCard.zw + .5;
        vec2 edge = min(uv, 1.0-uv);
        return vec4(texture2D(uPhoto, uv).rgb, smoothstep(.0,.065,min(edge.x,edge.y)));
      }

      // A dark studio with broad side lights and a narrower overhead strip.
      float light(vec3 ray, vec3 axis, float width) {
        float offset = dot(ray, normalize(axis));
        // Filter sub-pixel glints on steep crests.
        float footprint = .42*fwidth(offset);
        float spread = sqrt(width*width + footprint*footprint);
        float d = offset / spread;
        return exp(-d*d)*width/spread;
      }
      vec3 environment(vec3 ray) {
        float strip = light(ray, vec3(.28,.27,.84), .075);
        float window = light(ray, vec3(-.65,.53,.86), .25);
        float side = light(ray, vec3(1.0,.36,-.43), .11);
        float rim = light(ray, vec3(-.87,.21,.085), .055);
        return vec3(.054,.064,.079) + vec3(.9,.95,1.0) *
          (1.1*strip + .56*window + .67*side + .88*rim);
      }
      float area(vec2 p) {
        vec2 x = dFdx(p), y = dFdy(p);
        return abs(x.x*y.y - x.y*y.x);
      }
      void main() {
        vec3 eye = vec3(0.,1.,0.);
        vec3 n = normalize(vNormal);
        vec2 p = vPosition.xz;
        float t = max(uTime,0.0);
        float slope = length(n.xz);
        // Small cross-waves break the reflection along the travelling crest.
        n.xz += (.008 + .13*slope) * vec2(sin(37.0*p.y + 12.0*p.x + 6.0*t),
                                           cos(29.0*p.x - 17.0*p.y - 4.0*t));
        n = normalize(n);
        vec3 reflected = reflect(-eye,n);
        vec3 transmitted = refract(-eye,n,.75);
        vec2 floorPos = p - transmitted.xz * (.17 + vPosition.y) / transmitted.y;
        // Where the refracted light rays converge, the bed brightens.
        vec3 sun = refract(normalize(vec3(.43,-1.0,.5)),n,.75);
        vec2 footprint = p - sun.xz * (.13+vPosition.y) / sun.y;
        float focus = area(p) / max(.000001,area(footprint)+area(p));
        float grain = sin(13.0*floorPos.x+2.4*sin(11.0*floorPos.y+t)) +
                      cos(18.0*floorPos.y+sin(19.0*floorPos.x)-.8*t);
        vec3 bed = vec3(.066,.079,.096) + vec3(.005,.007,.009)*grain;
        vec2 offset = transmitted.xz * (.09*uViewport.x);
        vec2 photoUv = (vPixel+offset-uPreview.xy) * vec2(1.,-1.) / uPreview.zw + .5;
        vec2 margin = min(photoUv,1.0-photoUv);
        float inside = smoothstep(.0,.013,min(margin.x,margin.y));
        vec3 preview = texture2D(uPhoto,photoUv).rgb;
        bed = mix(bed,preview,uReveal*inside);
        bed += vec3(.82,.9,1.) * (.36*(focus-.5) + .85*vPosition.y);
        vec2 local = vPixel - uOrigin;
        float contact = smoothstep(-.105,-.02,uTime) * (1.-smoothstep(.055,.26,t))
                      * smoothstep(-1.,1.,local.y) * exp(-1.8*max(0.,local.y)/uCard.w);
        vec4 reflection = cardAt(local+offset);
        vec4 underwater = cardAt((local+offset)*vec2(1.,-1.));
        bed = mix(bed,underwater.rgb,.54*underwater.a*contact);
        vec3 sky = mix(environment(reflected),reflection.rgb,reflection.a*contact);
        float fresnel = .024 + .976*pow(1.0-clamp(dot(eye,n),0.0,1.0),5.0);
        float gloss = min(.63,fresnel + .68*slope + .23*reflection.a*contact);
        vec3 color = mix(bed,sky,gloss);
        // Leave the crest visible right up to the rounded inner rim.
        vec2 corner = abs(vPixel-.5*uViewport)-(.5*uViewport-17.);
        float inset = 17.-length(max(corner,0.))-min(max(corner.x,corner.y),0.);
        float feather = smoothstep(0.,7.,inset);
        float disturbance = smoothstep(.002,.065,slope+abs(vPosition.y)*5.0);
        float pool = (1.0-smoothstep(.2,.75,length(p))) * (1.-uReveal);
        float alpha = max(pool, disturbance) * feather * smoothstep(-.22,-.04,uTime) * uFade;
        gl_FragColor = vec4(color,alpha);
      }`
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 224, 144), liquid);
  scene.add(water);
  // Compile and upload while detached so a cold WebGL start can't skip the launch.
  renderer.render(scene, camera);
  const resize = new ResizeObserver(measure);
  resize.observe(panel);
  resize.observe(slot);
  return {
    canvas, duration,
    draw(time, pose, reveal) {
      if (time < -.22) return;
      if (!canvas.parentNode) panel.append(canvas);
      const progress = Math.max(0, time) / travelTime;
      uniforms.uTime.value = time;
      uniforms.uRadius.value = cornerRadius * progress * (1.12 - .12*progress);
      uniforms.uFade.value = 1 - THREE.MathUtils.smoothstep(time, travelTime, duration);
      uniforms.uCard.value.set(pose.x, pose.y, pose.width, pose.height);
      uniforms.uReveal.value = reveal;
      renderer.render(scene, camera);
    },
    dispose() {
      resize.disconnect();
      canvas.remove();
      texture.dispose();
      water.geometry.dispose();
      liquid.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  };
}
