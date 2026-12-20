// On-device person detection (TensorFlow.js COCO-SSD). Runs continuously on the
// camera feed and keeps the latest list of people in view.

export class Detector {
  constructor(video) {
    this.video = video;
    this.model = null;
    this.persons = [];      // [{ bbox:[x,y,w,h] in video px, score }]
    this.fps = 0;
    this.running = false;
    this.fake = null;       // test hook: function returning persons
    this.onStatus = () => {};
  }

  async load() {
    if (this.model) return;
    this.onStatus('Loading target detection…');
    try { await tf.setBackend('webgl'); } catch { /* falls back to default */ }
    await tf.ready();
    this.model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    this.onStatus('');
  }

  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    const loop = async () => {
      if (!this.running) return;
      try {
        if (this.fake) {
          this.persons = this.fake();
        } else if (this.model && this.video.readyState >= 2 && this.video.videoWidth) {
          const dets = await this.model.detect(this.video, 8, 0.5);
          this.persons = dets.filter((d) => d.class === 'person');
        }
      } catch (e) {
        console.warn('detect failed', e);
      }
      const now = performance.now();
      this.fps = this.fps * 0.9 + (1000 / Math.max(1, now - last)) * 0.1;
      last = now;
      // Yield a frame so the UI stays responsive.
      requestAnimationFrame(loop);
    };
    loop();
  }

  stop() { this.running = false; this.persons = []; }
}
