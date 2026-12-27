const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const source = require("./canvas-source.cjs");
const css = read("styles.css");

test("引导在空白处和连接端口绘制圆环，在菜单和按钮外绘制高亮框", () => {
  const classes = new Set(["hidden"]);
  const ring = { style: {}, classList: {
    toggle: (key, on) => on ? classes.add(key) : classes.delete(key),
    remove: key => classes.delete(key)
  }};
  const highlight = new Function("$", source.slice(source.indexOf("function highlightOnboardingCue("), source.indexOf("async function playOnboardingWorkflow(")) + "return highlightOnboardingCue;")(() => ring);
  for (const target of [undefined, {getBoundingClientRect: () => ({width:10,height:10}),classList:new Set(["port"])}]) {
    if (target) target.classList.contains = key => target.classList.has(key);
    highlight(100, 80, target);
    assert.ok(classes.has("is-point") && !classes.has("hidden"));
    assert.equal(ring.style.left, "84px");
    assert.equal(ring.style.top, "64px");
  }
  highlight(100, 80, {getBoundingClientRect: () => ({width:120,height:32}),classList:{contains:()=>false}});
  assert.ok(!classes.has("is-point"));
  assert.deepEqual(ring.style, {left:"36px", top:"60px", width:"128px", height:"40px"});
  assert.match(css, /\.onboarding-cue-ring \{[^}]*pointer-events: none/);
  assert.match(source, /function stopOnboardingWorkflow\(\) \{[\s\S]{0,100}onboardingCueRing.*hidden/);
  assert.match(read("index.html"), /id="onboardingCueRing"/);
});

test("贴边目标的坐标 0 不会跳到视口中心，交互区域与高亮区域一致", () => {
  const els = { onboardingTour: {querySelector:()=>({style:{}})}, onboardingSpotlight:{style:{}}, onboardingTargetBlocker:{style:{}} };
  const rect = new Function("els","innerWidth","innerHeight",source.slice(source.indexOf("function setOnboardingRect("),source.indexOf("function positionOnboardingCard(")) + "return setOnboardingRect;")(els,1200,800);
  const box = rect({getBoundingClientRect:()=>({left:0,top:0,right:100,bottom:40})});
  assert.deepEqual(box, {left:8,top:8,right:108,bottom:48,width:100,height:40});
  assert.deepEqual(els.onboardingSpotlight.style,els.onboardingTargetBlocker.style);
});

test("API 教程同时突出注册入口和第一步，光圈不拦截点击并尊重减少动效设置", () => {
  const html = read("index.html");
  for (const provider of ["apimartApiInfo", "agtokenApiInfo"]) {
    const start = html.indexOf('id="' + provider + '"');
    assert.ok(start >= 0);
    assert.match(html.slice(start, html.indexOf("</a>", start)), /class="api-register-link"/);
  }
  assert.match(css, /body\.onboarding-api-step #apiSettingsCard \.api-register-link \{[^}]*background: color-mix/);
  assert.match(css, /\.onboarding-tour\.api-step \.onboarding-item:first-child/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*body\.onboarding-api-step #apiSettingsCard \.api-register-link::after \{[^}]*pointer-events: none/);
  assert.ok(source.includes('document.body.classList.remove("onboarding-api-step")'));
});
