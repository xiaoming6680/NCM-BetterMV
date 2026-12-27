// Four monochrome stamps drawn once for the song. The shader moves the planes at
// different depths, wets the paper, lights the sky and reflects the boat.
import * as THREE from 'three';
import { rng } from './types.ts';

type Pen = CanvasRenderingContext2D;
type Random = () => number;

export function inkBrushes(seed: number): THREE.CanvasTexture {
  const page = document.createElement('canvas');
  const size = 768;
  page.width = page.height = size * 2;
  const g = page.getContext('2d')!;
  g.fillRect(0, 0, page.width, page.height);
  g.scale(size / 1000, size / 1000);
  [landscape, bamboo, skiff, circle].forEach((paint, i) => {
    g.save();
    g.translate((i % 2) * 1000, (i >> 1) * 1000);
    g.beginPath(); g.rect(0, 0, 1000, 1000); g.clip();
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineCap = g.lineJoin = 'round';
    paint(g, rng(seed + 311 * i));
    g.restore();
  });
  return new THREE.CanvasTexture(page);
}

function stroke(g: Pen, width: number, ...p: number[]) {
  g.lineWidth = width;
  g.beginPath(); g.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
  g.stroke();
}

function landscape(g: Pen, rand: Random) {
  // Broken ridgelines and the vertical, dry strokes on the face of a cliff.
  const edge: number[] = [];
  const points = [493, 536, 445, 378, 410, 242, 265, 154, 123, 212, 410, 476, 491, 385, 361, 327, 388, 518, 621, 656, 643, 729, 771, 802, 780, 821];
  function ridge(a: number, b: number, y: number, z: number) {
    if (b - a <= 1) { edge[a] = y; return; }
    const mid = (a + b) >> 1, h = (y + z) / 2 + (rand() - 0.5) * 9 * Math.sqrt(b - a);
    ridge(a, mid, y, h);
    ridge(mid, b, h, z);
  }
  for (let i = 0; i < 25; i++) ridge(i * 40, (i + 1) * 40, points[i], points[i + 1]);
  const wash = g.createLinearGradient(0, 100, 0, 920);
  wash.addColorStop(0, '#aaa'); wash.addColorStop(.58, '#777'); wash.addColorStop(1, '#000');
  g.fillStyle = wash;
  g.beginPath(); g.moveTo(0, 1000);
  edge.forEach((y, x) => g.lineTo(x, y));
  g.lineTo(1000, 1000); g.fill();
  g.fillStyle = '#fff';
  for (let i = 0; i < 470; i++) {
    const x = Math.floor(rand() * 965), y = edge[x] + rand() * 35;
    const h = (885 - y) * rand() ** 2, dx = h * (.1 + .13 * Math.sin(x / 32));
    g.strokeStyle = rand() < .32 ? '#000' : '#fff';
    g.globalAlpha = .025 + rand() * .17;
    stroke(g, 1 + rand() ** 3 * 14, x, y, x - dx * .5, y + h * .42, x - dx * .55 + 4, y + h * .58, x - dx, y + h);
  }
  g.strokeStyle = '#fff';
  for (let i = 0; i < 96; i++) {
    const x = Math.floor(rand() * 800), y = edge[x] + rand() * 20, h = 8 + 35 * rand() ** 3;
    g.globalAlpha = .46 + rand() * .5;
    const lean = (rand() - .58) * h * .7;
    stroke(g, h * .064, x, y + 4, x, y - .43 * h, x + lean, y - h);
    g.beginPath();
    for (let b = 0; b < 5; b++) {
      const yy = y - h + b * .115 * h, r = (.09 + rand() * .17) * h;
      const xx = x + lean * (1 - b / 5) + (rand() - .5) * h * .32;
      g.moveTo(xx + r, yy);
      g.ellipse(xx, yy, r, .46 * r, rand() - .5, 0, Math.PI * 2);
    }
    g.fill();
  }
}

function bamboo(g: Pen, rand: Random) {
  // The leaves are individual tapered brush strokes, growing in fans from the nodes.
  function leaf(x: number, y: number, a: number, length: number) {
    g.save(); g.translate(x, y); g.rotate(a); g.scale(length, length);
    g.beginPath(); g.moveTo(0, 0);
    g.bezierCurveTo(.21, -.11, .55, -.13, 1, .17);
    g.bezierCurveTo(.61, .025, .42, .12, 0, 0);
    g.fill(); g.restore();
  }
  function branch(x: number, y: number, dx: number, dy: number) {
    stroke(g, 3, x, y, x + dx * .34, y + dy * .53, x + dx * .75, y + dy, x + dx, y + dy * .93);
    for (let j = 0; j < 5; j++) {
      const xx = x + (j * .18 + .25) * dx, yy = y + dy * Math.min(1, .4 + j * .24);
      const dir = Math.sign(dx), h = (rand() - .53) * 116;
      stroke(g, 1.8, xx, yy, xx + dir * 45, yy + h);
      for (let k = 0; k < 4; k++) {
        g.globalAlpha = .53 + rand() * .46;
        leaf(xx + dir * 45, yy + h, (dir === 1 ? 0 : Math.PI) + dir * (-.89 + .56 * k + rand() * .34 + h / 158), 54 + rand() * 111);
      }
    }
  }
  for (const [start, lean, width] of [[30, .14, 17], [186, -.09, 32], [119, .34, 22], [315, -.36, 12]]) {
    let y = 1030, x = start;
    while (y > 0) {
      const h = 130 + rand() * 112, w = width * (.62 + .38 * y / 1030);
      const nx = x + h * lean + rand() * 6, ny = y - h;
      g.globalAlpha = .91;
      stroke(g, w, x, y, nx, ny);
      g.globalAlpha = .15;
      g.strokeStyle = '#000';
      stroke(g, w * .26, x - w * .23, y, nx - w * .23, ny);
      stroke(g, 3, x - w * .7, y - 4, x + w * .65, y - 1);
      g.strokeStyle = '#fff'; g.globalAlpha = .95;
      stroke(g, w * .18, x - w * .64, y, x, y + 3, x + w * .69, y);
      if (x > 80 && y < 920 && rand() > .28) branch(x, y, 130 + rand() * 234, -45 - rand() * 150);
      x = nx; y = ny;
    }
  }
  branch(15, 302, 225, -150);
  branch(281, 121, 350, -31);
}

function skiff(g: Pen) {
  const fill = (path: string) => g.fill(new Path2D(path));
  // A covered river boat, a single boatman and the long sweep of his pole.
  fill('M60 671 Q264 752 884 675 Q960 654 967 645 Q931 759 787 764 L233 774 Q125 768 60 671');
  fill('M423 695 Q426 459 545 475 L772 465 Q867 459 865 689 L831 690 Q827 502 770 507 Q717 510 717 690 Z');
  stroke(g, 9, 85, 663, 268, 693, 872, 658, 955, 630);
  stroke(g, 8, 739, 659, 752, 526);
  g.strokeStyle = '#000';
  for (let j = 0; j < 5; j++) {
    g.globalAlpha = .34;
    g.beginPath(); g.moveTo(575 + 45 * j, 481);
    g.quadraticCurveTo(472 + 49 * j, 482, 474 + 46 * j, 682); g.lineWidth = 5; g.stroke();
  }
  g.globalAlpha = 1;
  stroke(g, 6, 182, 724, 680, 729, 878, 707);
  g.strokeStyle = '#fff';
  fill('M182 397 L253 340 L336 392 Q251 420 182 397 M226 401 L277 402 L276 437 Q315 451 334 568 L375 623 L333 644 L351 697 L330 698 L289 606 L252 696 L228 697 L246 616 L209 613 L245 486 L194 521 L152 472 L159 452 L201 479 L224 448 L247 435 Z');
  stroke(g, 7, 96, 301, 305, 903);
  stroke(g, 10, 250, 672, 250, 706);
}

function circle(g: Pen, rand: Random) {
  // Dry brush circling a wet centre. Individual hairs break off near the tail.
  for (let j = 0; j < 132; j++) {
    const d = rand() - .5, start = rand() * .24;
    const end = 4.7 + rand() * 1.54;
    g.globalAlpha = .15 + rand() * .54;
    g.lineWidth = 1 + 11 * rand() ** 2;
    g.beginPath();
    for (let a = start; a < end; a += .055) {
      const r = 368 + d * (165 - 19 * a) + 11 * Math.sin(a * 3) + rand() * 6;
      g.lineTo(500 + Math.cos(a - 2.02) * r, 500 + Math.sin(a - 2.02) * r);
    }
    g.stroke();
  }
  for (let i = 0; i < 125; i++) {
    const a = rand() * 6.28, r = 392 + rand() * 148;
    g.globalAlpha = rand() * .82 + .18;
    g.beginPath(); g.arc(500 + r * Math.cos(a), 500 + r * Math.sin(a), 1 + 17 * rand() ** 4, 0, Math.PI * 2); g.fill();
  }
}
