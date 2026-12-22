// ── volume: the mouse wheel over the player's volume control ───────────────
// shared by both sites: up raises, down lowers by the step, clamped to 0–100 %, and the page doesn't scroll, only while
// the mouse is over the control (youtube-style: the rest of the player and the page scroll as usual). the event stops
// there, so a whole-player wheel volume (7tv on twitch) doesn't change it a second time.
// each site's adapter finds its slider under the mouse and sets the volume through that slider, the way a click or a
// drag would: then the slider, the player and the site's saved volume agree and a muted player unmutes. setting
// video.volume directly leaves the site's slider and saved volume behind.
const VOLUME = {
  // kick: a radix slider (role=slider, aria-valuenow 0–100, 0 while muted) next to the mute button; a pointer press on its
  // track sets the volume and kick's volume cookie. over the mute button and the slider.
  kick: {
    where: 'kick\'s mute button and volume slider',
    find(target) {
      const slider = $('volumeSlider');
      const area = $('muteButton')?.parentElement;
      return slider && area?.contains(slider) && area.contains(target) ? slider : null;
    },
    get: (slider) => Number(slider.getAttribute('aria-valuenow')),
    set(slider, volume) {
      const track = slider.parentElement.parentElement;
      const box = track.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        clientX: box.left + box.width * volume / 100, clientY: box.top + box.height / 2, button: 0 };
      track.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 }));
      track.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 }));
    },
  },
  // twitch: an <input type=range> (0–1, step 0.01, aria-valuenow 0–100, 0 while muted) in react; the native value setter
  // and an input event are what a drag does: player, slider and localStorage `volume` follow (checked live 2026-12-17).
  // only over the slider itself, not the mute button.
  twitch: {
    where: 'twitch\'s volume slider',
    find(target) {
      const slider = $('twitchVolumeSlider');
      return slider && slider.parentElement.contains(target) ? slider : null;
    },
    get: (slider) => Number(slider.getAttribute('aria-valuenow')),
    set(slider, volume) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(volume / 100));
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    },
  },
};

defineModule({
  id: 'volume',
  sites: ['kick', 'twitch'],
  name: 'scroll volume',
  hint: `the mouse wheel over ${VOLUME[SITE].where} changes the volume`,
  defaults: { step: '5' },
  fields: [
    ['controls', [
      ['step', 'volume step per scroll', [['1', '1%'], ['2', '2%'], ['3', '3%'], ['4', '4%'], ['5', '5%'], ['10', '10%']]],
    ]],
  ],
  // up to 0.4.x the player module had these as scrollVolume and volumeStep: taken over once
  load(settings) {
    const old = GM_getValue('player', {});
    if (GM_getValue('volume', null) !== null || !('scrollVolume' in old || 'volumeStep' in old)) return;
    if (old.volumeStep) settings.step = old.volumeStep;
    GM_setValue('volume', { ...settings });
    if (old.scrollVolume === false && !('volume' in enabled)) {
      enabled.volume = false;
      GM_setValue('modules', { ...enabled });
    }
  },
  start(settings) {
    const site = VOLUME[SITE];
    // a mouse notch (about 100 px) is one step; a touchpad sends many small events, which add up to one step per notch
    const NOTCH = 100;
    let rest = 0;
    document.addEventListener('wheel', (e) => {
      if (e.deltaY === 0) return;
      const slider = site.find(e.target);
      if (!slider) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const px = e.deltaMode ? e.deltaY * NOTCH : e.deltaY; // lines or pages: a mouse
      if (Math.abs(px) < NOTCH / 2) {
        if (rest * px < 0) rest = 0;
        rest += px;
        if (Math.abs(rest) < NOTCH) return;
      }
      rest = 0;
      const step = (Number(settings.step) || 5) * (px < 0 ? 1 : -1);
      const now = site.get(slider);
      const volume = Math.min(100, Math.max(0, now + step));
      if (volume !== now) site.set(slider, volume);
    }, { passive: false, capture: true });
    // the step is read on every wheel
    return { refresh() {} };
  },
});
