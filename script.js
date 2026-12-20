(() => {
"use strict";

const CHANNEL_NAME = "portaltab-sync";
const HEARTBEAT_MS = 500;
const PEER_TIMEOUT_MS = 1600;
const GEOMETRY_TOLERANCE = 90;
const BALL_RADIUS = 11;
const GRAVITY = 0;
const channel = new BroadcastChannel(CHANNEL_NAME);
const id = crypto.randomUUID();
const canvas = document.getElementById("scene");
const ctx = canvas.getContext("2d");
const idLabel = document.getElementById("window-id");
const peerLabel = document.getElementById("peer-status");
const portalLabel = document.getElementById("portal-status");
const spawnButton = document.getElementById("spawn-button");

idLabel.textContent = id.slice(0, 8);

let width = 0, height = 0, dpr = 1;
let peers = new Map();
let peer = null;
let lastFrame = 0;
let lastHeartbeat = 0;
let lastGeometry = 0;
let isOwner = true;
let handoffLock = false;
let ball = { x: 120, y: 140, vx: 220, vy: 130 };
let pointerStart = null;
let pointerCurrent = null;
let destroyed = false;
let ownershipInitialized = false;
let rafId = 0;

function getWindowBounds(windowId) {
  const chromeOffsetY = window.outerHeight - window.innerHeight;
  return {
    id: windowId,
    x: window.screenX,
    y: window.screenY + chromeOffsetY,
    width: window.innerWidth,
    height: window.innerHeight,
    timestamp: Date.now()
  };
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  width = rect.width;
  height = rect.height;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ball.x = clamp(ball.x, BALL_RADIUS, Math.max(BALL_RADIUS, width - BALL_RADIUS));
  ball.y = clamp(ball.y, BALL_RADIUS, Math.max(BALL_RADIUS, height - BALL_RADIUS));
  draw();
}

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

function send(type, payload = {}) {
  channel.postMessage({ type, from: id, sentAt: Date.now(), ...payload });
}

function sendHeartbeat() {
  const bounds = getWindowBounds(id);
  send("heartbeat", { bounds });
  lastHeartbeat = Date.now();
}

function discoverPeer() {
  const now = Date.now();
  for (const [peerId, data] of peers) {
    if (now - data.lastSeen > PEER_TIMEOUT_MS) peers.delete(peerId);
  }
  const available = [...peers.values()].filter(p => now - p.lastSeen <= PEER_TIMEOUT_MS);
  peer = available.sort((a, b) => a.id.localeCompare(b.id))[0] || null;
  if (peer && !ownershipInitialized) {
    // Deterministic initial owner: only one of the two windows starts with the ball.
    isOwner = id.localeCompare(peer.id) < 0;
    ownershipInitialized = true;
  }
  if (!peer) ownershipInitialized = false;
  updateHud();
}

function findHorizontalRelation(a, b) {
  const aRight = Math.abs((a.x + a.width) - b.x) <= GEOMETRY_TOLERANCE;
  const bRight = Math.abs((b.x + b.width) - a.x) <= GEOMETRY_TOLERANCE;
  const verticalOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (verticalOverlap <= 0) return null;
  if (aRight) return "right";
  if (bRight) return "left";
  return null;
}

function getPortalSide() {
  if (!peer) return null;
  const relation = findHorizontalRelation(getWindowBounds(id), peer.bounds);
  return relation;
}

function updateHud() {
  const connected = !!peer;
  const side = getPortalSide();
  peerLabel.textContent = connected ? `Connected (${peer.id.slice(0, 8)})` : "Searching…";
  portalLabel.textContent = side ? `${side.toUpperCase()} edge active` : "Inactive — align windows";
  document.body.classList.toggle("left-active", side === "left");
  document.body.classList.toggle("right-active", side === "right");
}

function acceptHandoff(message) {
  if (isOwner || message.to !== id || !message.ball || handoffLock) return;
  handoffLock = true;
  const bounds = getWindowBounds(id);
  const screenY = message.screenY;
  const localY = screenY - bounds.y;
  ball.x = message.enterFrom === "left" ? width - BALL_RADIUS - 1 : BALL_RADIUS + 1;
  ball.y = clamp(localY, BALL_RADIUS, height - BALL_RADIUS);
  ball.vx = message.vx;
  ball.vy = message.vy;
  isOwner = true;
  send("handoff-ack", { transferId: message.transferId, to: message.from });
  setTimeout(() => { handoffLock = false; }, 80);
}

channel.addEventListener("message", event => {
  const message = event.data;
  if (!message || message.from === id) return;
  if (message.type === "heartbeat" && message.bounds) {
    peers.set(message.from, { id: message.from, bounds: message.bounds, lastSeen: Date.now() });
    discoverPeer();
  } else if (message.type === "handoff") {
    acceptHandoff(message);
  } else if (message.type === "handoff-ack" && message.to === id) {
    // Acknowledgement confirms the receiving window accepted ownership.
  } else if (message.type === "goodbye") {
    peers.delete(message.from);
    discoverPeer();
  }
});

function transferBall(side) {
  if (!peer || !side || !isOwner || handoffLock) return false;
  const relation = getPortalSide();
  if (relation !== side) return false;
  const peerBounds = peer.bounds;
  const myBounds = getWindowBounds(id);
  const screenY = myBounds.y + ball.y;
  if (screenY < peerBounds.y || screenY > peerBounds.y + peerBounds.height) return false;

  const transferId = crypto.randomUUID();
  send("handoff", {
    to: peer.id,
    transferId,
    ball: true,
    screenY,
    vx: ball.vx,
    vy: ball.vy,
    enterFrom: side === "right" ? "left" : "right"
  });
  isOwner = false;
  handoffLock = true;
  ball.vx = 0;
  ball.vy = 0;
  setTimeout(() => { handoffLock = false; }, 120);
  return true;
}

function update(dt) {
  if (!isOwner || pointerCurrent) return;
  ball.vy += GRAVITY * dt;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  if (ball.y - BALL_RADIUS < 0) {
    ball.y = BALL_RADIUS;
    ball.vy = Math.abs(ball.vy);
  } else if (ball.y + BALL_RADIUS > height) {
    ball.y = height - BALL_RADIUS;
    ball.vy = -Math.abs(ball.vy);
  }

  if (ball.x - BALL_RADIUS <= 0) {
    if (transferBall("left")) return;
    ball.x = BALL_RADIUS;
    ball.vx = Math.abs(ball.vx);
  } else if (ball.x + BALL_RADIUS >= width) {
    if (transferBall("right")) return;
    ball.x = width - BALL_RADIUS;
    ball.vx = -Math.abs(ball.vx);
  }
}

function draw() {
  if (!ctx || !width || !height) return;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "#e5e5e5";
  ctx.lineWidth = 1;
  ctx.strokeRect(.5, .5, width - 1, height - 1);

  const side = getPortalSide();
  if (side) {
    ctx.strokeStyle = "#16803c";
    ctx.lineWidth = 4;
    ctx.shadowColor = "#16803c";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    const x = side === "left" ? 2 : width - 2;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  if (isOwner) {
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = "#111";
    ctx.fill();
    ctx.strokeStyle = "#555";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  if (pointerStart && pointerCurrent) {
    ctx.strokeStyle = "#777";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pointerStart.x, pointerStart.y);
    ctx.lineTo(pointerCurrent.x, pointerCurrent.y);
    ctx.stroke();
  }
}

function frame(timestamp) {
  if (destroyed) return;
  const dt = lastFrame ? Math.min((timestamp - lastFrame) / 1000, 0.04) : 0;
  lastFrame = timestamp;
  update(dt);
  draw();
  rafId = requestAnimationFrame(frame);
}

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

canvas.addEventListener("pointerdown", event => {
  pointerStart = pointerPosition(event);
  pointerCurrent = pointerStart;
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", event => {
  if (!pointerStart) return;
  pointerCurrent = pointerPosition(event);
});
canvas.addEventListener("pointerup", event => {
  if (!pointerStart) return;
  const end = pointerPosition(event);
  const dx = pointerStart.x - end.x;
  const dy = pointerStart.y - end.y;
  if (isOwner) {
    ball.vx = clamp(dx * 4, -900, 900);
    ball.vy = clamp(dy * 4, -900, 900);
    if (Math.abs(ball.vx) + Math.abs(ball.vy) < 100) {
      ball.vx = 220;
      ball.vy = -100;
    }
  } else {
    isOwner = true;
    ball.x = end.x;
    ball.y = end.y;
    ball.vx = clamp(dx * 4, -900, 900);
    ball.vy = clamp(dy * 4, -900, 900);
  }
  pointerStart = null;
  pointerCurrent = null;
});
canvas.addEventListener("pointercancel", () => { pointerStart = null; pointerCurrent = null; });

spawnButton.addEventListener("click", () => {
  isOwner = true;
  ownershipInitialized = true;
  handoffLock = false;
  ball = { x: Math.max(BALL_RADIUS + 1, width / 2), y: Math.max(BALL_RADIUS + 1, height / 2), vx: 220, vy: 130 };
});

function onUnload() {
  if (destroyed) return;
  destroyed = true;
  send("goodbye");
  channel.close();
  cancelAnimationFrame(rafId);
  clearInterval(heartbeatTimer);
  clearInterval(peerTimer);
}
window.addEventListener("beforeunload", onUnload);
window.addEventListener("resize", () => { resizeCanvas(); sendHeartbeat(); });
window.addEventListener("pageshow", () => { sendHeartbeat(); });

const heartbeatTimer = setInterval(sendHeartbeat, HEARTBEAT_MS);
const peerTimer = setInterval(discoverPeer, 300);
resizeCanvas();
sendHeartbeat();
rafId = requestAnimationFrame(frame);
})();