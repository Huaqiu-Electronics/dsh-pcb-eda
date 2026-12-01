// Draw the joints separately so the head, gaze, paws and tail can react independently.
export function createCatPainter(canvas) {
  const g = canvas.getContext("2d");
  const ink = "#593a30", ginger = "#ec9956", cream = "#fff0cf";
  const stripe = "#bd653e", mint = "#319680";
  const paths = new Map();
  function shape(d, fill, outline = ink, width = 2.8) {
    if (!paths.has(d)) paths.set(d, new Path2D(d));
    const path = paths.get(d);
    if (fill) { g.fillStyle = fill; g.fill(path); }
    if (outline) { g.strokeStyle = outline; g.lineWidth = width; g.stroke(path); }
  }
  function oval(x, y, w, h, fill, outline, width = 2) {
    g.beginPath();
    g.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    if (outline) { g.strokeStyle = outline; g.lineWidth = width; g.stroke(); }
  }
  function paw(x, y, angle, pads) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    shape("M-7 4Q-12 -6 -7 -11Q-3 -15 0 -11Q4 -15 8 -10Q15 -8 11 0Q10 9 4 13Q-4 15 -7 4Z", cream);
    if (pads) {
      oval(1, 0, 4.5, 3.6, "#df9984");
      for (const [x,y] of [[-5,-6],[1,-8],[7,-6]]) oval(x,y,1.8,2.1,"#df9984");
    } else shape("M-3 -9L-2 -6M3 -10L4 -7", null, "#ba997b", 1.2);
    g.restore();
  }
  function eye(x, closed, gazeX, gazeY) {
    g.save(); g.translate(x, 0);
    if (closed) shape("M-7 0Q0 -6 7 0", null, ink, 3.6);
    else {
      oval(0, 0, 7.1, 8.3, "#fff5d9", ink, 2);
      oval(gazeX * 2, gazeY * 1.6, 4.7, 6.6, "#493a31");
      oval(-1.6 + gazeX * 1.6, -3 + gazeY, 1.8, 2, "#fff9e9");
    }
    g.restore();
  }
  return function paint(state, seconds, gazeX, gazeY, still) {
    const t = still ? 0 : seconds;
    const wave = Math.sin(t * 3.2), sleep = state === "sleep", busy = state === "work";
    const held = state === "drag", happy = state === "pat" || state === "jump";
    const alert = state === "wait";
    g.setTransform(canvas.width / 160, 0, 0, canvas.height / 160, 0, 0);
    g.clearRect(0, 0, 160, 160);
    g.lineCap = "round"; g.lineJoin = "round";
    const rise = held ? 7 : state === "jump" && !still ? 14 * Math.abs(Math.sin(t * 5)) : 0;
    oval(81, 142, 42 - rise / 2, 4.6 - rise / 6, "rgba(82,57,40,.16)");
    g.save();
    g.translate(0, -rise + (still ? 0 : Math.sin(t * 2) * 0.65));
    // Striped tail curls up behind the haunch.
    g.save(); g.translate(102, 125); g.rotate(sleep ? .28 : .09 * wave);
    shape("M-9 2C8 14 33 4 36 -15C40 -36 27 -48 19 -40C12 -33 24 -26 22 -16C20 -4 5 -5 -6 -11Z", ginger);
    shape("M20 -39Q28 -46 33 -33L35 -27Q27 -30 21 -25Q16 -33 20 -39Z", cream, null);
    shape("M23 -19Q30 -23 36 -18L35 -13Q29 -17 22 -12Z", stripe, null);
    shape("M17 -5Q22 -6 26 0L22 3Q20 -1 14 -2Z", stripe, null);
    g.restore();
    // A pear-shaped body, with a bib and two separate hind feet.
    shape("M49 91Q39 103 42 119Q39 133 55 137Q77 144 99 137Q115 133 108 115Q109 99 96 88Z", ginger);
    shape("M57 97Q69 101 88 95Q99 105 98 124Q95 139 75 137Q55 137 53 126Q50 112 57 97Z", cream, null);
    oval(52, held ? 139 : 135, 12, 6.4, cream, ink);
    oval(96, held ? 140 : 135, 12, 6.4, cream, ink);
    // The kerchief carries a miniature copper pad and a stitched trace.
    shape("M44 92Q74 105 104 90L99 103L75 120Q71 122 68 117L58 106L46 103Z", mint);
    shape("M82 109L91 103L90 100", null, "#a6dec2", 1.6);
    oval(80,110,2.2,2.2,"#f5c368",ink,1);
    g.save();
    const tilt = held ? -.12 : happy ? -.09 : alert ? .10 : sleep ? -.14 : gazeX * .035;
    g.translate(74 + gazeX * 1.5, 92 + (sleep ? 7 : busy ? 2 : 0));
    g.rotate(tilt);
    g.translate(-74, -92);
    // The ears, cheek tufts and chin share one silhouette even at toolbar size.
    shape("M28 61Q24 43 29 23Q30 18 35 21L56 34Q77 27 92 34L111 19Q116 15 118 22Q122 38 117 59Q125 68 119 76L123 77Q118 87 108 91Q97 101 76 102Q52 103 38 95Q29 91 24 83L29 82Q21 75 23 69L28 70Z", ginger);
    shape("M32 49Q30 36 32 26L48 37Z", "#eaa48f", null);
    shape("M101 37L113 25Q116 35 113 48Z", "#eaa48f", null);
    shape("M53 36L62 33L63 45Q58 48 53 36ZM68 32L78 31L75 46Q71 53 69 45ZM84 32L91 34L84 44Q80 46 82 39Z",stripe,null);
    shape("M25 65L38 69L27 71ZM26 77L40 76L31 82ZM118 62L107 68L119 67ZM119 73L105 76L116 79Z",stripe,null);
    shape("M35 83Q39 75 51 77Q58 79 65 74Q73 70 80 76Q86 80 93 77Q105 74 111 82Q112 94 93 98Q54 107 35 88Z",cream,null);
    oval(48,77,6.3,3,"#eaaa88"); oval(99,76,6.3,3,"#eaaa88");
    g.save(); g.translate(gazeX * 1.7, 66 + gazeY);
    const blink = !still && t % 4.7 > 4.52;
    eye(55, sleep || happy || blink, gazeX, gazeY);
    eye(91, sleep || happy || blink, gazeX, gazeY);
    g.restore();
    shape("M69 77Q74 74 79 77Q77 81 74 82Q71 81 69 77Z","#a15a4a",ink,1.7);
    shape("M74 82Q73 88 68 85M74 82Q76 87 81 84",null,ink,1.7);
    shape("M39 81L22 78M39 85L24 87M105 80L121 76M105 84L122 86",null,ink,1.5);
    g.restore();
    // A tiny PCB gives the working pose an identifiable silhouette.
    if (busy) {
      shape("M55 119L86 107L107 119L75 133Z","#286b61");
      shape("M66 119L75 116L80 119L85 117M77 125L82 122L89 123L95 120",null,"#f3c879",1.5);
      oval(65,119,1.7,1.7,"#f3c879"); oval(95,120,1.7,1.7,"#f3c879");
    }
    paw(busy ? 56 : 57, held ? 118 : busy ? 117 + wave*1.5 : 125, held ? -.55 : -.14, held);
    if (happy || alert) paw(105, 99 + wave*1.6, .36 + wave*.16, true);
    else paw(busy ? 96 : 88, held ? 120 : busy ? 115 - wave*1.5 : 126, held ? .55 : busy ? .6 : .12, held);
    g.restore();
    if (happy) {
      g.save(); g.translate(119, 39 - wave*2);
      shape("M0 5C-15 -3 -9 -12 -2 -8L0 -5C7 -15 17 -6 6 2Z","#ee8772",ink,1.6); g.restore();
    } else if (sleep || alert) {
      g.save(); g.translate(123, 43 + wave);
      if (sleep) shape("M-4 0L3 0L-3 6L4 6M4 -8L10 -8L5 -3L11 -3",null,ink,2);
      else { shape("M1 -9L1 -3",null,ink,3.2); oval(1,2,1.6,1.6,ink); }
      g.restore();
    }
  };
}
