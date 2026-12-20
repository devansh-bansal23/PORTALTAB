# PortalTab — Two-Window Physics Handoff

A Vanilla JavaScript two-window physics sandbox. Open the same deployed URL in two separate browser windows and place them side-by-side to discover a peer and transfer a moving ball across the shared horizontal edge.

## Features
- Canvas-rendered moving ball with delta-time motion using `requestAnimationFrame`.
- Click-and-flick launching by dragging on the canvas.
- Peer discovery and window geometry broadcast through `BroadcastChannel`.
- Window bounds use `screenX`, `screenY`, `innerWidth`, `innerHeight` and browser chrome offset.
- Horizontal left/right portal detection and ball handoff.
- Ball handoff carries velocity and maps its vertical position through desktop screen coordinates.
- Active portal edge indicator.
- Heartbeat expiry and peer cleanup after approximately 1.6 seconds.
- Reset / Spawn Ball control.
- `beforeunload` cleanup and channel close.

## Setup
1. Deploy this project and open the same URL in two separate browser windows (not merely two tabs).
2. Arrange the windows side-by-side with their content areas vertically overlapping.
3. Wait for the HUD to show a connected peer and an active left/right edge.
4. Drag on the canvas to launch or flick the ball.
5. Watch it cross the shared edge into the other window.
6. Close one window; the remaining window should mark the peer disconnected after the heartbeat timeout.

Browser permission and operating-system window placement behavior can affect screen geometry. Keep both windows on the same display and avoid browser zoom differences while testing.

## Technical implementation
`getWindowBounds()` broadcasts each window's desktop position and viewport dimensions, compensating for browser chrome with `outerHeight - innerHeight`. `findHorizontalRelation()` detects adjacent left/right edges within a tolerance and requires vertical overlap.

The animation loop uses `requestAnimationFrame` and delta time. `transferBall()` sends a unique transfer ID, destination window ID, desktop-space ball Y coordinate and velocity. The sender relinquishes ownership immediately; `acceptHandoff()` checks the target ID and ownership before creating the receiving ball. This prevents the two windows from intentionally simulating the same ball simultaneously.

Heartbeat messages are sent every 500ms. A peer is removed after 1600ms without a heartbeat. `beforeunload` sends a goodbye message, closes the BroadcastChannel and cancels timers and animation frames.

## README questions

### Question 01 — What is sent during handoff, and how is Y aligned?
The handoff message contains `to`, `transferId`, `ball`, `screenY`, `vx`, `vy` and `enterFrom`, in addition to the sender ID and send timestamp. `screenY` is calculated as the sender's content-area screen Y (`screenY + chromeOffsetY`) plus the ball's local Y. In the receiving window, `acceptHandoff()` computes `localY = message.screenY - bounds.y` and clamps it into the receiver viewport. This maps the ball to the same desktop vertical coordinate even if the windows are offset vertically.

### Question 02 — What happens at the portal edge, and how are duplicate handoffs prevented?
In `update()`, the ball is advanced using delta time. When its left or right edge reaches the viewport boundary, `transferBall()` verifies that a peer is adjacent on that side and that the ball's desktop Y lies within the peer's vertical bounds. It sends one handoff message, then immediately sets `isOwner = false` and zeros the sender's velocity. The receiver accepts only messages addressed to its own ID and only when it does not already own the ball. The unique `transferId` identifies the transfer. This ownership gate prevents the sender from repeatedly broadcasting the same crossing.

## Screenshots
Add real screenshots from your two-window browser test in `screenshots/` and embed them here:
- `screenshots/two-windows-connected.png`
- `screenshots/ball-handoff.png`
- `screenshots/peer-disconnected.png`

## Deployment
Push this folder to a GitHub repository and enable GitHub Pages from `main` / root. Open the same deployed URL in two separate windows for the cross-window test.
