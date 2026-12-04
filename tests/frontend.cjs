const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
let server,browser,page,url;
const root=path.resolve(__dirname,'..');
before(async()=>{
  server=http.createServer(async(req,res)=>{
    const pathname=decodeURIComponent(req.url.split('?')[0]);
    const prefix=process.env.DEMO_TEST_PATH;
    if(prefix&&!pathname.startsWith(prefix)){res.writeHead(404);return res.end();}
    const local=prefix?pathname.slice(prefix.length):pathname.slice(1);
    const relative=prefix?path.join('dist/demo',local||'index.html'):pathname==='/'?'dev/index.html':local;
    const file=path.resolve(root,relative);
    if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end();}
    try{const data=await fs.readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);}catch{res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  url=`http://127.0.0.1:${server.address().port}${process.env.DEMO_TEST_PATH||'/'}`;
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
});
after(async()=>{await browser?.close();await new Promise(resolve=>server?.close(resolve));});
beforeEach(async()=>{await page?.close();page=await browser.newPage({viewport:{width:1440,height:1100}});await page.goto(url);await page.locator('room-comfort-card').first().waitFor();});
const salon=()=>page.locator('room-comfort-card').filter({has:page.getByRole('heading',{name:'Salon',exact:true})});
test('all configured rooms appear with real controls',async()=>{
  assert.equal(await page.locator('room-comfort-card').count(),3);
  assert.equal(await salon().getByRole('button',{name:'Heat boost',exact:true}).count(),1);
  assert.equal(await salon().getByRole('slider',{name:'Target temperature'}).inputValue(),'21.5');
});
test('temperature plus and minus use the room climate service',async()=>{
  await salon().getByRole('button',{name:'Target temperature +',exact:true}).click();
  assert.equal(await salon().getByRole('slider').inputValue(),'22');
  const call=await page.evaluate(()=>demo.calls.at(-1));
  assert.deepEqual(call,{domain:'climate',service:'set_temperature',data:{temperature:22},target:{entity_id:'climate.salon'}});
  await salon().getByRole('button',{name:'Target temperature −',exact:true}).click();
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
});
test('boost starts, counts down, then cancels without changing the target',async()=>{
  await salon().getByRole('button',{name:'Heat boost',exact:true}).click();
  assert.equal(await salon().locator('[data-countdown]').count(),1);
  assert.match(await salon().locator('[data-countdown]').textContent(),/^19:5\d|20:00$/);
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
  await salon().getByRole('button',{name:'Cancel boost',exact:true}).click();
  assert.equal(await salon().locator('[data-countdown]').count(),0);
  assert.equal(await page.evaluate(()=>demo.states['climate.salon'].attributes.desired_ac_mode),'off');
});
test('mode buttons call climate set_hvac_mode',async()=>{
  await salon().getByRole('button',{name:'Cool',exact:true}).click();
  assert.equal(await page.evaluate(()=>demo.states['climate.salon'].state),'cool');
  await salon().getByRole('button',{name:'Off',exact:true}).click();
  assert.equal(await page.evaluate(()=>demo.states['climate.salon'].state),'off');
});
test('Cool stays visible with setup guidance in a radiator-only room',async()=>{
  const room=page.locator('room-comfort-card').filter({has:page.getByRole('heading',{name:'Biuro',exact:true})});
  const cool=room.getByRole('button',{name:'Cool',exact:true});
  assert.equal(await cool.isVisible(),true);
  assert.equal(await cool.isDisabled(),true);
  assert.match(await room.locator(".source-hint").first().textContent(),/Assign an air conditioner/);
});
test('cooling targets are separate and selected when switching to Cool',async()=>{
  const input=salon().getByRole('spinbutton',{name:'home cooling temperature',exact:true});
  await input.fill('25');await input.press('Tab');
  await page.waitForFunction(()=>demo.calls.at(-1)?.domain==='number');
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
  await salon().getByRole('button',{name:'Cool',exact:true}).click();
  assert.equal(await salon().getByRole('slider').inputValue(),'25');
  assert.equal(await salon().locator('.pid-demand').count(),0);
  await salon().getByRole('button',{name:'Heat',exact:true}).click();
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
});
test('return mode selector uses the HA select service and cools on return',async()=>{
  await salon().getByRole('combobox',{name:'Coming home mode',exact:true}).selectOption('cool');
  const call=await page.evaluate(()=>demo.calls.at(-1));
  assert.deepEqual(call,{domain:'select',service:'select_option',data:{option:'cool'},target:{entity_id:'select.salon_coming_home_mode'}});
  await page.locator('room-comfort-home-controls').getByRole('switch',{name:'Prepare for my return',exact:true}).click();
  assert.equal(await page.evaluate(()=>demo.states['climate.salon'].state),'cool');
  assert.equal(await salon().getByRole('slider').inputValue(),'24');
});
test('automation help has blueprint and setup links',async()=>{
  const help=page.locator('room-comfort-home-controls .automation-help');
  await help.locator('summary').click();
  assert.equal(await help.getByRole('link',{name:/Open HA blueprints/}).getAttribute('href'),'/config/blueprint/dashboard');
  assert.match(await help.getByRole('link',{name:/Setup guide/}).getAttribute('href'),/docs\/automations.md$/);
});
test('observe mode shows planned outputs and live control can be enabled',async()=>{
  await page.locator('#observe').click();
  assert.match(await salon().locator('.observe').textContent(),/Controller demand/);
  await salon().getByRole('switch',{name:'Enable control',exact:true}).click();
  assert.equal(await salon().getByRole('switch',{name:'Disable control',exact:true}).getAttribute('aria-checked'),'true');
});
test('offline AC disables cooling and boost and shows a useful fault',async()=>{
  await page.locator('#fault').click();
  assert.equal(await salon().getByRole('button',{name:'Heat boost',exact:true}).isDisabled(),true);
  assert.equal(await salon().getByRole('button',{name:'Cool',exact:true}).isDisabled(),true);
  assert.match(await salon().locator('.messages').textContent(),/AC unavailable/);
  await page.getByRole('button',{name:'Needs attention',exact:true}).click();
  assert.equal(await page.locator('room-comfort-card').count(),1);
});
test('sensor faults do not display a fabricated room temperature',async()=>{
  await page.evaluate(()=>{demo.replace('climate.salon',null,{current_temperature:null,demand_status:'sensor_unavailable',controller_status:'sensor_unavailable'});demo.refresh();});
  assert.equal(await salon().getByRole('button',{name:'Heat boost',exact:true}).isDisabled(),true);
  assert.match(await salon().locator('.reading-value').textContent(),/—/);
  assert.match(await salon().locator('.messages').textContent(),/sensor unavailable or stale/);
});
test('service errors are visible and controls recover',async()=>{
  await page.evaluate(()=>demo.failNext());
  await salon().getByRole('button',{name:'Heat boost',exact:true}).click();
  assert.match(await salon().getByRole('alert').textContent(),/Device did not respond/);
  assert.equal(await salon().getByRole('button',{name:'Heat boost',exact:true}).isEnabled(),true);
});
test('device details use HA more-info events',async()=>{
  await salon().locator('summary').click();
  await salon().getByRole('button',{name:/Radiator · balcony/}).click();
  assert.match(await page.locator('#toast').textContent(),/climate.salon_radiator_1/);
});
test('radiator details update when only the last-contact sensor changes',async()=>{
  await page.evaluate(()=>{
    const id='sensor.balcony_last_seen';
    demo.states[id]={entity_id:id,state:'unknown',attributes:{device_class:'timestamp'}};
    demo.replace('climate.salon',null,{radiator_last_seen_entities:{'climate.salon_radiator_1':id}});
    demo.refresh();
  });
  await salon().locator('summary').click();
  const contact=salon().locator('[data-last-seen]');
  assert.equal(await contact.count(),1);
  assert.match(await contact.textContent(),/Last contact · Unknown/);
  await page.evaluate(()=>{
    demo.replace('sensor.balcony_last_seen','2026-12-01T12:15:00+00:00');
    demo.refresh();
  });
  assert.match(await contact.textContent(),/Last contact · Dec 1, 2026/);
});
test('selective window pauses label the chosen radiator and the return delay',async()=>{
  await page.evaluate(()=>{
    demo.replace('climate.salon',null,{window_paused_radiators:['climate.salon_radiator_1']});
    demo.refresh();
  });
  assert.match(await salon().locator('.condition-note').textContent(),/Window pause · selected radiators/);
  await salon().locator('summary').click();
  assert.match(await salon().getByRole('button',{name:/Radiator · balcony/}).textContent(),/Window pause/);
  await page.evaluate(()=>{
    demo.replace('climate.salon',null,{window_resuming:true});
    demo.refresh();
  });
  assert.match(await salon().locator('.condition-note').textContent(),/Windows closed · waiting to resume/);
});
test('a bypassed window stays visible and marks the room as needing attention',async()=>{
  await page.evaluate(()=>{
    const id='binary_sensor.demo_window';
    demo.states[id]={entity_id:id,state:'on',attributes:{friendly_name:'Test Window'}};
    demo.replace('climate.salon',null,{windows:[id],window_bypassed_contacts:[id]});
    demo.refresh();
  });
  assert.match(await salon().locator('.condition-note').textContent(),/Contact bypassed/);
  await salon().locator('summary').click();
  assert.match(await salon().getByRole('button',{name:/Test Window/}).textContent(),/Contact bypassed/);
  await page.getByRole('button',{name:'Needs attention',exact:true}).click();
  assert.equal(await salon().count(),1);
});
test('filters and search select the correct rooms',async()=>{
  await page.getByRole('button',{name:'Cooling',exact:true}).click();
  assert.equal(await page.locator('room-comfort-card').count(),1);
  assert.equal(await page.getByRole('heading',{name:'Sypialnia',exact:true}).count(),1);
  await page.getByRole('button',{name:'All rooms',exact:true}).click();
  await page.getByRole('searchbox').fill('biuro');
  assert.equal(await page.locator('room-comfort-card').count(),1);
  assert.equal(await page.getByRole('heading',{name:'Biuro',exact:true}).count(),1);
  await page.getByRole('searchbox').fill('does not exist');
  assert.match(await page.locator('.no-matches').textContent(),/No rooms match/);
});
test('HTML from entity names and service errors is escaped',async()=>{
  await page.evaluate(()=>{demo.replace('climate.salon',null,{room_name:'<img src=x onerror="window.injected=true">'});demo.refresh();});
  assert.equal(await page.locator('room-comfort-card img').count(),0);
  assert.equal(await page.evaluate(()=>window.injected),undefined);
});
test('graphical card editor emits config-changed',async()=>{
  await page.evaluate(()=>{const editor=document.createElement('room-comfort-card-editor');editor.setConfig({entity:'climate.salon'});editor.hass=demo.hass;editor.addEventListener('config-changed',e=>window.editorConfig=e.detail.config);document.body.append(editor);});
  const editor=page.locator('room-comfort-card-editor');
  await editor.locator('select[data-key=entity]').selectOption('climate.biuro');
  assert.equal(await page.evaluate(()=>window.editorConfig.entity),'climate.biuro');
});
test('Polish labels and dark theme render',async()=>{
  await page.locator('#language').selectOption('pl');
  assert.equal(await page.getByRole('button',{name:'Dogrzewanie',exact:true}).count(),1);
  await page.locator('#theme').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
});
test('missing room and empty overview have setup states',async()=>{
  await page.evaluate(()=>{const card=document.createElement('room-comfort-card');card.setConfig({entity:'climate.missing'});card.hass=demo.hass;document.body.append(card);for(const id of Object.keys(demo.states)){if(id==='climate.salon'||id==='climate.biuro'||id==='climate.sypialnia')delete demo.states[id];}demo.refresh();});
  assert.match(await page.locator('room-comfort-overview .empty').textContent(),/Make your first room/);
  assert.match(await page.locator('body > room-comfort-card .empty').textContent(),/Choose a Room Comfort/);
});
test('desktop and mobile layouts fit without horizontal scrolling',async()=>{
  await fs.mkdir(path.join(root,'docs/images'),{recursive:true});
  await page.screenshot({path:path.join(root,'docs/images/desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  assert.equal(overflow,false);
  await page.screenshot({path:path.join(root,'docs/images/mobile.png'),fullPage:true});
  await page.locator('#theme').click();
  await page.setViewportSize({width:1440,height:1100});
  await page.screenshot({path:path.join(root,'docs/images/dark.png'),fullPage:true});
});

test('vacation is an explicit household switch and applies configured targets',async()=>{
  const home=page.locator('room-comfort-home-controls');
  await home.getByRole('switch',{name:'Vacation',exact:true}).click();
  assert.equal(await home.getByRole('switch',{name:'Vacation',exact:true}).getAttribute('aria-checked'),'true');
  assert.equal(await salon().getByRole('slider').inputValue(),'17');
  assert.match(await home.locator('.profile').textContent(),/Vacation/);
});

test('coming-home switch exits vacation, selects Home targets and shows timeout',async()=>{
  const home=page.locator('room-comfort-home-controls');
  await home.getByRole('switch',{name:'Vacation',exact:true}).click();
  await home.getByRole('switch',{name:'Prepare for my return',exact:true}).click();
  assert.equal(await home.getByRole('switch',{name:'Vacation',exact:true}).getAttribute('aria-checked'),'false');
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
  assert.equal(await home.locator('[data-prewarm-countdown]').count(),1);
  assert.match(await home.locator('.prewarm-state').textContent(),/Heating or cooling to Home targets/);
});

test('prewarm-ready state remains an active switch',async()=>{
  const home=page.locator('room-comfort-home-controls');
  await home.getByRole('switch',{name:'Prepare for my return',exact:true}).click();
  await page.evaluate(()=>{demo.replace('sensor.home_mode',null,{prewarm_ready:true});demo.refresh();});
  assert.match(await home.locator('.prewarm-state').textContent(),/Ready — holding/);
  assert.equal(await home.getByRole('switch',{name:'Prepare for my return',exact:true}).getAttribute('aria-checked'),'true');
});

test('room profile temperatures are editable through HA number entities',async()=>{
  const input=salon().getByRole('spinbutton',{name:'away temperature',exact:true});
  await input.fill('19.5');
  await input.press('Tab');
  await page.waitForFunction(()=>demo.calls.at(-1)?.domain==='number');
  const call=await page.evaluate(()=>demo.calls.at(-1));
  assert.equal(call.service,'set_value');
  assert.equal(call.data.value,19.5);
  assert.equal(call.target.entity_id,'number.salon_away_temperature');
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
});

test('PID demand is explicitly calculated demand rather than valve opening',async()=>{
  assert.match(await salon().locator('.pid-demand').textContent(),/PID · heat demand/);
  assert.equal(await salon().locator('meter').getAttribute('value'),'42');
});

test('presence chips show individual membership and explain the all-away rule',async()=>{
  const home=page.locator('room-comfort-home-controls');
  assert.match(await home.locator('.trackers').textContent(),/Dominik · inside/);
  assert.match(await home.locator('.home-bottom').textContent(),/every tracker outside/);
});

test('compact controls change the same room entity and retain mode controls',async()=>{
  const mini=page.locator('room-comfort-mini-card').first();
  await mini.getByRole('button',{name:'Target temperature +',exact:true}).click();
  assert.equal(await salon().getByRole('slider').inputValue(),'22');
  await mini.getByRole('button',{name:'Cool',exact:true}).click();
  assert.equal(await page.evaluate(()=>demo.states['climate.salon'].state),'cool');
  assert.match(await mini.locator('[data-target]').textContent(),/24/);
});

test('status tile opens HA room details',async()=>{
  await page.locator('room-comfort-status-card').first().getByRole('button').click();
  assert.match(await page.locator('#toast').textContent(),/climate.salon/);
});

test('outdoor conditions, window delay and room presence are visible',async()=>{
  assert.match(await salon().locator('.condition-note').textContent(),/Heat < 16°C/);
  assert.match(await salon().locator('.condition-note').textContent(),/10s delay/);
  assert.match(await salon().locator('.condition-note').textContent(),/Presence detected/);
  await page.evaluate(()=>{demo.replace('climate.salon',null,{controller_status:'room_unoccupied',condition_status:'room_unoccupied',room_occupied:false});demo.refresh();});
  assert.match(await salon().locator('.status').textContent(),/Room empty/);
  assert.match(await page.locator('room-comfort-mini-card').first().locator('.status').textContent(),/Room empty/);
});

test('compact and tile cards fit two dashboard columns on mobile',async()=>{
  await page.setViewportSize({width:390,height:844});
  const widths=await page.locator('.demo-widget').evaluateAll(nodes=>nodes.map(n=>({client:n.clientWidth,scroll:n.shadowRoot.querySelector('.compact').scrollWidth})));
  assert.ok(widths.every(x=>x.scroll<=x.client),JSON.stringify(widths));
  await page.locator('#widget-showcase').screenshot({path:path.join(root,'docs/images/widgets.png')});
});

test('demo scenarios pause Salon for weather, windows and elapsed absence',async()=>{
  await page.getByRole('combobox',{name:'Demo scenario',exact:true}).selectOption('outdoor');
  assert.match(await salon().locator('.status').textContent(),/warm outdoors/);
  assert.equal(await page.evaluate(()=>demo.states['climate.salon'].attributes.desired_radiator_heat),false);
  await page.getByRole('combobox',{name:'Demo scenario',exact:true}).selectOption('window');
  assert.match(await salon().locator('.status').textContent(),/Window open/);
  await page.getByRole('combobox',{name:'Demo scenario',exact:true}).selectOption('empty');
  assert.match(await salon().locator('.status').textContent(),/Room empty/);
  await page.locator('room-comfort-home-controls').getByRole('switch',{name:'Prepare for my return',exact:true}).click();
  assert.doesNotMatch(await salon().locator('.status').textContent(),/Room empty/);
});

test('everyone-away scenario uses Away targets and reset restores the demo',async()=>{
  await page.getByRole('combobox',{name:'Demo scenario',exact:true}).selectOption('away');
  assert.equal(await salon().getByRole('slider').inputValue(),'19');
  assert.match(await page.locator('room-comfort-home-controls .profile').textContent(),/Away/);
  await page.getByRole('button',{name:'Reset demo',exact:true}).click();
  assert.equal(await salon().getByRole('slider').inputValue(),'21.5');
  assert.equal(await page.getByRole('combobox',{name:'Demo scenario',exact:true}).inputValue(),'normal');
});

test('demo configuration links explain installed-HA actions without leaving the page',async()=>{
  const before=page.url();
  await page.getByRole('link',{name:'Add room',exact:true}).click();
  assert.equal(page.url(),before);
  assert.match(await page.locator('#toast').textContent(),/public demo uses simulated entities/);
});

