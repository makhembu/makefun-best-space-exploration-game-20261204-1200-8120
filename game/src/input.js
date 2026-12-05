export function createInput(canvas) {
  const keys = new Set();
  const mouse = { x: 0, y: 0, worldX: 0, worldY: 0, down: false, clicked: false, rightClicked: false };
  let wheel = 0;
  const pressed = new Set();

  window.addEventListener('keydown', (e) => {
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','Tab','KeyW','KeyA','KeyS','KeyD','KeyE','KeyF','KeyM','KeyR','KeyQ','ShiftLeft','ShiftRight','Enter','Escape','Digit1','Digit2','Digit3'].includes(e.code)) e.preventDefault();
    keys.add(e.code);
    if (!e.repeat) pressed.add(e.code);
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); });
  window.addEventListener('blur', () => { keys.clear(); mouse.down = false; });

  function updateMouse(e) {
    const r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) * (canvas.width / r.width);
    mouse.y = (e.clientY - r.top) * (canvas.height / r.height);
  }
  canvas.addEventListener('mousemove', updateMouse);
  canvas.addEventListener('mousedown', (e) => { updateMouse(e); mouse.down = true; if (e.button === 0) mouse.clicked = true; if (e.button === 2) mouse.rightClicked = true; });
  window.addEventListener('mouseup', (e) => { updateMouse(e); if (e.button === 0) mouse.down = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => { wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });

  function down(code) { return keys.has(code); }
  function wasPressed(code) { return pressed.has(code); }
  function consumePressed(code) { const had = pressed.has(code); pressed.delete(code); return had; }
  function takeClick() { const c = mouse.clicked; mouse.clicked = false; return c; }
  function takeRightClick() { const c = mouse.rightClicked; mouse.rightClicked = false; return c; }
  function takeWheel() { const w = wheel; wheel = 0; return w; }
  function endFrame() { pressed.clear(); mouse.clicked = false; mouse.rightClicked = false; wheel = 0; }

  return { keys, mouse, down, wasPressed, consumePressed, takeClick, takeRightClick, takeWheel, endFrame };
}
