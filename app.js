const script1 = document.createElement('script');
script1.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
script1.onload = () => {
    const script2 = document.createElement('script');
    script2.src = 'https://cdn.jsdelivr.net/npm/three@0.128/examples/js/loaders/GLTFLoader.js';
    script2.onload = init;
    document.head.appendChild(script2);
};
document.head.appendChild(script1);

const FLIGHTS = [
    { file: 'traj_0.json', label: 'R1 · 0°  SBGR→SJK' },
    { file: 'traj_1.json', label: 'R2 · 180° SBGR→SJK' },
    { file: 'traj_2.json', label: 'R1 · 0°  Taubaté→SJK' },
    { file: 'traj_3.json', label: 'R2 · 180° Taubaté→SJK' },
];

function init() {
    mapboxgl.accessToken = window.MAPBOX_TOKEN;

    const map = new mapboxgl.Map({
        container: 'map',
        style: 'mapbox://styles/mapbox/satellite-streets-v12',
        center: [-45.88, -23.23],
        zoom: 12, pitch: 45, bearing: 0,
        antialias: true
    });

    let flightData        = [];
    let wrapper           = null;
    let innerModel        = null;
    let modelMaxDim       = 1;
    let playing           = false;
    let currentIndex      = 0;
    let speed             = 5;
    let currentHeadingRad = 0;
    let visualScaleMeters = 500;
    let cameraMode        = 'overview';
    let currentFlight     = 0;

    map.on('load', async () => {
        map.addSource('mapbox-dem', {
            type: 'raster-dem',
            url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
            tileSize: 512, maxzoom: 14
        });
        map.setTerrain({ source: 'mapbox-dem', exaggeration: 1.3 });

        // ── Three.js ──────────────────────────────────────────────────────
        const customLayer = {
            id: 'aircraft-layer', type: 'custom', renderingMode: '3d',

            onAdd(map, gl) {
                this.camera = new THREE.Camera();
                this.scene  = new THREE.Scene();
                this.scene.add(new THREE.AmbientLight(0xffffff, 4));
                const sun = new THREE.DirectionalLight(0xffffff, 6);
                sun.position.set(1, 2, 1);
                this.scene.add(sun);

                wrapper = new THREE.Group();
                this.scene.add(wrapper);

                const loader = new THREE.GLTFLoader();
                loader.load('./models/ec135.glb', (gltf) => {
                    const model = gltf.scene;
                    const box    = new THREE.Box3().setFromObject(model);
                    const center = box.getCenter(new THREE.Vector3());
                    const size   = box.getSize(new THREE.Vector3());
                    modelMaxDim  = Math.max(size.x, size.y, size.z);
                    model.position.sub(center);
                    model.rotation.x = Math.PI / 2;
                    model.rotation.y = 0;
                    model.traverse((child) => {
                        if (child.isMesh) {
                            child.material = child.material.clone();
                            child.material.depthTest  = false;
                            child.material.depthWrite = false;
                            child.renderOrder = 999;
                        }
                    });
                    innerModel = model;
                    wrapper.clear();
                    wrapper.add(model);
                }, undefined, err => console.error('Erro GLB:', err));

                this.renderer = new THREE.WebGLRenderer({
                    canvas: map.getCanvas(), context: gl, antialias: true
                });
                this.renderer.autoClear = false;
            },

            render(gl, matrix) {
                if (!wrapper || !flightData.length) return;
                const idx = Math.floor(currentIndex);
                const p   = flightData[idx];
                if (!p) return;

                const terrainElev = map.queryTerrainElevation([p.lon, p.lat]) || 0;
                const altM = terrainElev + p.alt;
                const mc   = mapboxgl.MercatorCoordinate.fromLngLat([p.lon, p.lat], altM);

                wrapper.position.set(mc.x, mc.y, mc.z);

                const s = mc.meterInMercatorCoordinateUnits() * visualScaleMeters / modelMaxDim;
                wrapper.scale.set(s, s, s);

                if (idx < flightData.length - 1) {
                    const next = flightData[idx + 1];
                    const heading = Math.atan2(next.lon - p.lon, next.lat - p.lat);
                    wrapper.rotation.z = heading + Math.PI / 2;
                    if (innerModel) {
                        const dt     = next.simt - p.simt;
                        const dalt_m = next.alt - p.alt;
                        const gs_ms  = Math.max(p.gs * 0.5144, 1);
                        const vspeed = dt > 0 ? dalt_m / dt : 0;
                        const pitch  = Math.max(-0.3, Math.min(0.3, Math.atan2(vspeed, gs_ms)));
                        innerModel.rotation.x = Math.PI / 2 - pitch;
                    }
                }

                this.camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix);
                this.renderer.resetState();
                this.renderer.render(this.scene, this.camera);
                map.triggerRepaint();
            }
        };
        map.addLayer(customLayer);

        // ── Carregar voo ──────────────────────────────────────────────────
        async function loadFlight(idx) {
            currentFlight = idx;
            playing = false;
            currentIndex = 0;
            document.getElementById('play').textContent = '▶ Play';

            const res = await fetch(`./data/${FLIGHTS[idx].file}`);
            flightData = await res.json();
            console.log(`Voo ${idx} carregado: ${flightData.length} pontos`);

            const coords = flightData.map(p => [p.lon, p.lat]);
            if (map.getSource('route')) {
                map.getSource('route').setData({
                    type: 'Feature',
                    geometry: { type: 'LineString', coordinates: coords }
                });
            } else {
                map.addSource('route', { type: 'geojson', data: {
                    type: 'Feature',
                    geometry: { type: 'LineString', coordinates: coords }
                }});
                map.addLayer({ id: 'route-line', type: 'line', source: 'route',
                    paint: { 'line-color': '#00ffff', 'line-width': 2, 'line-opacity': 0.8 } });
            }

            if (flightData.length) {
                const p0 = flightData[0];
                map.flyTo({ center: [p0.lon, p0.lat], zoom: 12, pitch: 45, duration: 1000 });
            }

            FLIGHTS.forEach((_, i) => {
                const btn = document.getElementById(`flight-btn-${i}`);
                if (btn) {
                    btn.style.background = i === idx ? '#0cf' : '#333';
                    btn.style.color      = i === idx ? '#000' : '#fff';
                }
            });
            const lbl = document.getElementById('flight-label');
            if (lbl) lbl.textContent = FLIGHTS[idx].label;
        }

        // Carrega voo indicado por ?flight=N na URL (padrão 0)
        const _fp = parseInt(new URLSearchParams(window.location.search).get('flight') || '0', 10);
        await loadFlight((_fp >= 0 && _fp < FLIGHTS.length) ? _fp : 0);

        // ── Câmera ────────────────────────────────────────────────────────
        function updateCamera(p) {
            if (!p) return;
            const bearingDeg = currentHeadingRad * 180 / Math.PI;

            // Pouso: câmera próxima e inclinada para mostrar toque no chão
            if (p.alt < 100) {
                const t = Math.max(0, p.alt / 100);
                const dist = (200 + 300 * t) / 111320;
                const cLon = p.lon - dist * Math.sin(currentHeadingRad);
                const cLat = p.lat - dist * Math.cos(currentHeadingRad);
                map.easeTo({ center: [cLon, cLat], zoom: 16 + (1 - t), pitch: 65, bearing: bearingDeg, duration: 100 });
                return;
            }

            if (cameraMode === 'overview') {
                const behind = 1500 / 111320;
                const cLon = p.lon - behind * Math.sin(currentHeadingRad);
                const cLat = p.lat - behind * Math.cos(currentHeadingRad);
                map.easeTo({ center: [cLon, cLat], zoom: 13, pitch: 55, bearing: bearingDeg, duration: 150 });
            } else {
                const ahead = 500 / 111320;
                const cLon = p.lon + ahead * Math.sin(currentHeadingRad);
                const cLat = p.lat + ahead * Math.cos(currentHeadingRad);
                map.jumpTo({ center: [cLon, cLat], zoom: 15, pitch: 70, bearing: bearingDeg });
            }
        }

        // ── Loop ──────────────────────────────────────────────────────────
        function animate() {
            if (playing && flightData.length) {
                currentIndex += speed;
                if (currentIndex >= flightData.length) currentIndex = 0;
            }
            const idx = Math.floor(currentIndex);
            const p   = flightData[idx];
            if (p) {
                if (idx < flightData.length - 1) {
                    const next = flightData[idx + 1];
                    currentHeadingRad = Math.atan2(next.lon - p.lon, next.lat - p.lat);
                }
                updateCamera(p);
                if (playing) {
                    document.getElementById('stats').innerHTML =
                        `<b>t:</b> ${p.simt.toFixed(1)} s<br>` +
                        `<b>Alt:</b> ${(p.alt * 3.28084).toFixed(0)} ft<br>` +
                        `<b>CAS:</b> ${p.cas.toFixed(1)} kt<br>` +
                        `<b>GS:</b> ${p.gs.toFixed(1)} kt`;
                }
            }
            requestAnimationFrame(animate);
        }
        animate();

        // ── Controles básicos ─────────────────────────────────────────────
        document.getElementById('play').onclick = () => {
            playing = !playing;
            document.getElementById('play').textContent = playing ? '⏸ Pause' : '▶ Play';
        };
        document.getElementById('reset').onclick = () => {
            playing = false; currentIndex = 0;
            document.getElementById('play').textContent = '▶ Play';
        };
        document.getElementById('speed').onchange = e => { speed = Number(e.target.value); };

        // ── Seletor de voo ────────────────────────────────────────────────
        document.getElementById('hud').insertAdjacentHTML('beforeend', `
            <div style="margin-top:10px;border-top:1px solid #444;padding-top:8px">
              <div style="font-size:11px;color:#aaa;margin-bottom:4px">SELECIONAR VOO</div>
              <div id="flight-label" style="font-size:11px;color:#0cf;margin-bottom:6px;font-weight:bold">${FLIGHTS[0].label}</div>
              <div style="display:flex;flex-direction:column;gap:4px">
                ${FLIGHTS.map((f, i) => `
                  <button id="flight-btn-${i}"
                    style="background:${i===0?'#0cf':'#333'};color:${i===0?'#000':'#fff'};
                           border:none;padding:5px 8px;border-radius:4px;cursor:pointer;
                           font-size:11px;text-align:left">
                    ${f.label}
                  </button>`).join('')}
              </div>
            </div>`);

        FLIGHTS.forEach((_, i) => {
            document.getElementById(`flight-btn-${i}`).onclick = () => loadFlight(i);
        });

        // ── Câmera / escala ───────────────────────────────────────────────
        document.getElementById('hud').insertAdjacentHTML('beforeend', `
            <div style="margin-top:8px;display:flex;gap:6px">
              <button id="btnOverview" style="background:#0cf;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-weight:bold">🗺 Rota</button>
              <button id="btnFollow"   style="background:#333;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer">✈ Chase</button>
            </div>
            <div style="margin-top:8px">
              <b>Escala:</b> <span id="scaleVal">500</span> m
              <input id="scaleSlider" type="range" min="50" max="2000" step="50"
                     value="500" style="width:100%;display:block;margin-top:4px">
            </div>
        `);

        const styleBtn = (active) => {
            document.getElementById('btnOverview').style.cssText =
                active === 'overview'
                    ? 'background:#0cf;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-weight:bold'
                    : 'background:#333;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer';
            document.getElementById('btnFollow').style.cssText =
                active === 'follow'
                    ? 'background:#0cf;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-weight:bold'
                    : 'background:#333;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer';
        };
        document.getElementById('btnOverview').onclick = () => { cameraMode = 'overview'; styleBtn('overview'); };
        document.getElementById('btnFollow').onclick   = () => { cameraMode = 'follow';   styleBtn('follow');   };

        document.getElementById('scaleSlider').oninput = e => {
            visualScaleMeters = Number(e.target.value);
            document.getElementById('scaleVal').textContent = e.target.value;
        };
    });
}
