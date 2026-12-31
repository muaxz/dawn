(() => {
  if (customElements.get('bridal-try-on') || !window.HTMLDialogElement) return;

  const endpoint = 'https://madame-bridal-tryon.ozerr-emre10.workers.dev';
  const requestOptions = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' };
  let loading;
  function turnstile() {
    if (window.turnstile?.render) return Promise.resolve(window.turnstile);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        loading = null;
        reject(new Error('Verification unavailable'));
      };
      const timer = setTimeout(fail, 16000);
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onerror = fail;
      script.onload = () => {
        if (!window.turnstile?.render) return fail();
        clearTimeout(timer);
        resolve(window.turnstile);
      };
      document.head.appendChild(script);
    });
    return loading;
  }

  // The gateway reconstructs the image URL using the boutique's own Shopify host.
  function dressPath(src) {
    if (!src) return '';
    try {
      const url = new URL(src, location.href);
      let path = url.pathname;
      if (url.hostname === 'cdn.shopify.com') path = path.replace(/^\/s\/files\/(?:\d+\/)+/, '/cdn/shop/');
      return /^\/cdn\/shop\/(files|products)\/[^/]+\.(jpe?g|png|webp|avif)$/i.test(path) ? path : '';
    } catch { return ''; }
  }

  // Redraw locally so the original file, name and camera metadata stay off the wire.
  async function preparePhoto(file) {
    if (file.size > 12000000 || !['image/jpeg','image/webp','image/png'].includes(file.type)) throw Error();
    const image = new Image();
    image.src = URL.createObjectURL(file);
    try {
      await image.decode();
      const width = image.naturalWidth, height = image.naturalHeight;
      if (Math.min(width,height) < 128 || width * height > 52000000) throw Error();
      const scale = Math.min(1, 1536 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [.9,.76,.6]) {
        const jpeg = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',quality));
        if (jpeg?.type === 'image/jpeg' && jpeg.size <= 1600000) return jpeg;
      }
      throw Error();
    } finally { URL.revokeObjectURL(image.src); }
  }

  // Keep the original preview intact. Only the local export gets the boutique name.
  async function previewFile(image, name) {
    const canvas = document.createElement('canvas');
    const width = canvas.width = image.naturalWidth;
    const height = canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fffcf7';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0);

    const size = Math.min(width, height) * .028;
    const shade = ctx.createLinearGradient(0, height - size * 4, 0, height);
    shade.addColorStop(0, 'rgba(33, 15, 24, 0)');
    shade.addColorStop(1, 'rgba(33, 15, 24, .68)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, height - size * 4, width, size * 4);
    ctx.font = size + 'px Georgia, serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fffcf7';
    ctx.fillText('Madame Bridal Boutique', width - size, height - size);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .95));
    if (!blob) throw new Error('Export unavailable');
    return new File([blob], name, {type:blob.type});
  }

  const errors = {
    verify: 'Please complete the security check again.',
    image: 'Choose a different full-length photo and try again.',
    large: 'Please try a smaller photo.',
    garment: 'This dress photo is unavailable for try-on. Please try another colour or style.',
    limit: 'The try-on limit has been reached. Please try again later.',
    declined: 'We couldn’t create this preview. Try a clear photo of one fully dressed adult.',
    offline: 'Virtual try-on is temporarily unavailable.',
    provider: 'We couldn’t create the preview. Please try again later.'
  };

  class FittingRoom extends HTMLElement {
    connectedCallback() {
      if (this.life || this.closest('quick-add-modal') || this.dataset.api !== endpoint) return;
      this.life = new AbortController();
      const {signal} = this.life;
      const find = (selector) => this.querySelector(selector);
      this.dialog = find('dialog');
      this.pick = find('.bto-pick');
      this.file = find('[type=file]');
      this.consent = find('[type=checkbox]');
      this.submit = find('[data-submit]');
      this.retry = find('[data-retry]');
      this.status = find('.bto-status');
      this.heading = find('.bto-heading h2');
      this.pair = find('.bto-pair');
      this.inputs = find('.bto-inputs');
      this.progress = find('.bto-progress');
      this.steps = this.progress.querySelectorAll('li');
      this.wait = find('[data-wait]');
      this.elapsed = find('[data-elapsed]');
      this.photo = find('[data-photo]');
      this.result = find('.bto-result');
      this.actions = find('.bto-actions');
      this.original = find('[data-original]');
      this.output = find('[data-output]');
      this.views = this.result.querySelectorAll('button[data-view]');
      this.slider = find('[type=range]');
      this.divider = find('.bto-divider');
      this.download = find('[data-download]');
      this.share = find('[data-share]');
      this.exportNote = find('.bto-export-note');
      this.reference = find('[data-reference]');
      this.editor = this.hasAttribute('data-editor');
      this.formVariant = this.closest('product-info')?.querySelector('product-form form [name="id"]');
      this.dress = dressPath(this.dataset.dress);
      this.generation = 0;
      this.session = 0;
      this.verification = 0;
      this.idle = true;
      this.ready = this.editor;
      find('[data-editor-note]').hidden = !this.editor;
      if (this.editor) this.submit.textContent = 'AI off in theme editor';
      const on = (node,event,fn) => node?.addEventListener(event,fn,{signal});
      on(find('.bto-open'),'click',() => {
        this.reset();
        this.dialog.showModal();
        this.verify();
        this.dialog.scrollTop = 0;
      });
      for (const close of [find('.bto-close'),find('[data-done]')]) on(close,'click',()=>this.dialog.close());
      on(this.dialog,'close',()=>this.reset());
      on(window,'pagehide',()=>{ this.dialog.close(); this.reset(); });
      on(this.pick,'click',()=>this.file.click());
      on(this.file,'change',()=>this.choose());
      on(this.consent,'change',()=>this.sync());
      on(this.retry,'click',()=>this.verify());
      on(this.submit,'click',()=>this.generate());
      on(find('[data-cancel]'),'click',()=>{
        ++this.session;
        this.job?.abort();
        this.output.removeAttribute('src');
        this.setLoading(false);
        this.note('Preview cancelled. You can use the same photo to try again.');
        this.verify();
        this.heading.focus({preventScroll:true});
        this.dialog.scrollTop = 0;
      });
      for (const button of this.views) on(button,'click',()=>this.setView(button.dataset.view));
      on(this.slider,'input',()=>this.updateSplit());
      on(this.share,'click',()=>this.sharePreview());
      on(find('.bto-another'),'click',()=>{ this.reset(); this.verify(); this.pick.focus({preventScroll:true}); this.dialog.scrollTop = 0; });
      on(this.formVariant,'change',()=>{ this.hidden = true; this.dialog.close(); });
      on(this.closest('product-info'),'change',e=>{
        if (e.target.closest('variant-selects')) this.hidden = true;
      });
      if (typeof subscribe === 'function' && typeof PUB_SUB_EVENTS !== 'undefined') {
        this.unsubscribe = subscribe(PUB_SUB_EVENTS.variantChange, ({data})=>{
          if (data.sectionId !== this.dataset.section) return;
          const next = data.html.querySelector('bridal-try-on');
          this.dialog.close();
          this.dress = dressPath(next?.dataset.dress);
          if (this.dress) this.reference.src = next.dataset.dress;
          this.sync();
        });
      }
      this.sync();
      if (!this.editor) this.loadStatus(signal);
    }

    disconnectedCallback() {
      if (!this.life) return;
      this.life.abort();
      this.life = null;
      this.unsubscribe?.();
      this.dialog.close();
      this.reset();
    }

    async loadStatus(signal) {
      const deadline = setTimeout(()=>{ if (!signal.aborted) this.health?.abort(); },8000);
      this.health = new AbortController();
      try {
        const resp = await fetch(endpoint + '/status', {...requestOptions,signal:this.health.signal});
        if (!resp.ok) return;
        const data = await resp.json();
        if (signal.aborted || data.enabled !== true || !data.siteKey) return;
        this.key = data.siteKey;
        this.ready = true;
        this.sync();
      } catch { /* Purchasing still works when the preview service is offline. */ }
      finally { clearTimeout(deadline); }
    }

    sync() {
      this.hidden = !this.ready || !this.dress || (this.formVariant && !this.formVariant.value);
      this.pick.disabled = this.consent.disabled = !this.idle;
      const waiting = !this.editor && this.idle && this.blob && this.consent.checked && !this.token && this.checking;
      this.submit.disabled = this.editor || !this.idle || !this.blob || !this.consent.checked || !this.token;
      this.submit.hidden = !this.result.hidden || !this.retry.hidden;
      if (!this.editor) this.submit.textContent = waiting ? 'Checking security…' : 'Preview this dress';
      this.pair.setAttribute('aria-busy',String(!this.idle));
    }

    setView(view) {
      this.result.dataset.view = view;
      for (const button of this.views) button.setAttribute('aria-pressed',String(button.dataset.view === view));
      this.slider.hidden = this.divider.hidden = view !== 'slider';
      this.querySelector('[data-view-hint]').textContent = {
        pair: 'Choose Slider to compare details or Try-on only for a closer look.',
        slider: 'Drag the divider left or right to compare your photos.',
        preview: 'Choose Side by side or Slider to compare with your original photo.'
      }[view];
      this.updateSplit();
    }

    updateSplit() {
      this.result.style.setProperty('--split',this.slider.value+'%');
      this.slider.setAttribute('aria-valuetext',this.slider.value+'% original, '+(100-this.slider.value)+'% try-on');
    }

    setLoading(active) {
      clearInterval(this.timer);
      this.idle = !active;
      this.progress.hidden = !active;
      this.querySelector('.bto-spark').hidden = !active;
      this.inputs.hidden = active || !this.result.hidden;
      this.pair.hidden = !this.result.hidden;
      this.actions.hidden = this.result.hidden;
      this.heading.textContent = active ? 'Creating your look' : (this.result.hidden ? 'Virtual fitting room' : 'Your try-on is ready');
      this.querySelector('[data-pick-label]').textContent = active ? 'Your photo' : 'Change photo';
      this.sync();
      if (!active) return;
      this.note();
      this.heading.focus({preventScroll:true});
      this.dialog.scrollTop = 0;
      let delayed = false;
      this.setFinishing(false);
      const started = performance.now();
      const tick = () => {
        const seconds = Math.floor((performance.now() - started) / 1000);
        this.elapsed.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
        if (seconds >= 60 && !this.steps[1].hasAttribute('data-complete') && !delayed) {
          delayed = true;
          this.wait.textContent = 'Still waiting for your preview. Keep this window open a little longer.';
        }
      };
      tick();
      this.timer = setInterval(tick, 1000);
    }

    setFinishing(finishing) {
      this.steps[1].toggleAttribute('data-complete',finishing);
      this.steps[finishing ? 1 : 2].removeAttribute('aria-current');
      this.steps[finishing ? 2 : 1].setAttribute('aria-current','step');
      this.wait.textContent = finishing ? 'Getting your photos ready to compare…' : 'Keep this window open. This may take a minute.';
    }

    note(message='', error=false) {
      this.status.textContent = message;
      this.status.toggleAttribute('data-error',error);
    }

    clearWidget() {
      ++this.verification;
      this.checking = false;
      this.retry.hidden = true;
      this.token = '';
      if (this.widget != null) window.turnstile?.remove(this.widget);
      this.widget = null;
      this.querySelector('[data-verification]').replaceChildren();
    }

    clearPhoto() {
      ++this.generation;
      this.blob = null;
      this.original.removeAttribute('src');
      if (this.photo.src) URL.revokeObjectURL(this.photo.src);
      this.photo.removeAttribute('src');
      this.photo.hidden = true;
      this.file.value = '';
      this.querySelector('.bto-placeholder').hidden = false;
      this.querySelector('[data-pick-label]').hidden = true;
    }

    clearExport() {
      if (this.download.hasAttribute('href')) URL.revokeObjectURL(this.download.href);
      this.download.removeAttribute('href');
      this.exportFile = null;
      this.download.hidden = this.share.hidden = this.exportNote.hidden = true;
      this.share.disabled = false;
    }

    async prepareExport(image, id) {
      try {
        const file = await previewFile(image, this.download.download);
        if (id !== this.session || !this.dialog.open) return;
        this.download.href = URL.createObjectURL(file);
        this.download.hidden = false;
        // Prepare the file before the click so the native share sheet opens on that gesture.
        if (navigator.share && navigator.canShare?.({files:[file]})) {
          this.exportFile = file;
          this.share.hidden = false;
        }
      } catch {
        if (id !== this.session || !this.dialog.open || !this.download.hidden) return;
        this.exportNote.textContent = 'The preview is ready, but the download is unavailable on this device.';
        this.exportNote.hidden = false;
      }
    }

    async sharePreview() {
      const file = this.exportFile;
      if (!file || this.share.disabled || !this.dialog.open) return;
      this.share.disabled = true;
      this.exportNote.hidden = true;
      try {
        await navigator.share({files:[file]});
      } catch (error) {
        if (file !== this.exportFile || error.name === 'AbortError') return;
        this.exportNote.textContent = 'Download the image to share it from your device.';
        this.exportNote.hidden = false;
      } finally {
        if (file === this.exportFile) this.share.disabled = false;
      }
    }

    reset() {
      ++this.session;
      this.job?.abort();
      this.clearExport();
      this.clearPhoto();
      this.clearWidget();
      this.consent.checked = false;
      this.result.hidden = true;
      this.output.removeAttribute('src');
      this.slider.value = '50';
      this.note();
      this.setLoading(false);
    }

    async choose() {
      const file = this.file.files[0];
      if (!file || !this.idle) return;
      if (this.blob) this.consent.checked = false;
      this.clearPhoto();
      this.sync();
      const id = this.generation;
      this.note('Preparing your photo on this device…');
      try {
        const blob = await preparePhoto(file);
        if (id !== this.generation || !this.dialog.open) return;
        this.blob = blob;
        this.photo.src = URL.createObjectURL(blob);
        this.photo.hidden = false;
        this.querySelector('.bto-placeholder').hidden = true;
        this.querySelector('[data-pick-label]').hidden = false;
        this.note();
        this.sync();
      } catch {
        if (id === this.generation) this.note('Choose a readable JPG, PNG or WebP photo up to 12 MB.',true);
      }
    }

    // Turnstile checks the browser independently of the photo and consent.
    async verify() {
      if (this.editor || !this.dialog.open || !this.ready) return;
      this.clearWidget();
      this.checking = true;
      this.sync();
      const id = this.verification;
      const active = () => this.verification === id && this.dialog.open;
      const failed = () => {
        if (active()) {
          this.token = '';
          this.checking = false;
          this.retry.hidden = false;
          this.sync();
        }
        return true;
      };
      try {
        const api = await turnstile();
        if (!active()) return;
        const container = this.querySelector('[data-verification]');
        this.widget = api.render(container, {
          sitekey:this.key, action:'bridal_tryon', theme:'light',
          appearance:'interaction-only', 'refresh-expired':'auto',
          size:this.inputs.clientWidth<300?'compact':'flexible', 'response-field':false,
          callback:token=>{
            if (!active()) return;
            this.checking = false;
            this.retry.hidden = true;
            this.token = token;
            this.sync();
          },
          'error-callback':failed,
          'expired-callback':()=>{
            if (!active()) return;
            this.token = '';
            this.checking = true;
            this.sync();
          }
        });
      } catch { failed(); }
    }

    async generate() {
      if (this.editor || !this.dialog.open || !this.ready || !this.idle || !this.blob || !this.consent.checked || !this.token) return;
      const id = this.session;
      const job = this.job = new AbortController();
      const timeout = setTimeout(()=>job.abort(),110000);
      const token = this.token;
      this.clearWidget();
      this.setLoading(true);
      try {
        const response = await fetch(endpoint+'/try-on',{
          ...requestOptions,method:'POST',signal:job.signal,body:this.blob,
          headers:{'Content-Type':'image/jpeg','X-Tryon-Consent':'adult-self-v1',
            'X-Tryon-Dress':this.dress,'X-Turnstile-Token':token}
        });
        const payload = await response.json();
        if (id !== this.session || !this.dialog.open) return;
        if (!response.ok) throw new Error(payload.error);
        if (!['image/png','image/jpeg','image/webp'].includes(payload.mimeType) || !payload.data) throw Error();
        this.setFinishing(true);
        this.output.src = 'data:'+payload.mimeType+';base64,'+payload.data;
        await this.output.decode();
        if (id !== this.session || !this.dialog.open) return;
        // Reuse the local object URL until reset. Only the generated image is exported.
        this.original.src = this.photo.src;
        this.result.hidden = false;
        this.setView(window.matchMedia('(max-width: 600px)').matches ? 'preview' : 'pair');
        this.setLoading(false);
        this.heading.focus({preventScroll:true});
        this.dialog.scrollTop = 0;
        this.prepareExport(this.output, id);
      } catch (error) {
        if (id !== this.session || !this.dialog.open) return;
        this.output.removeAttribute('src');
        this.setLoading(false);
        this.note(job.signal.aborted ? 'Your preview took too long. Please try again.' :
          (Object.hasOwn(errors,error.message) ? errors[error.message] : errors.provider),true);
        if (!['limit','offline','garment'].includes(error.message)) this.verify();
      } finally {
        clearTimeout(timeout);
        if (id === this.session && this.status.hasAttribute('data-error')) this.dialog.scrollTop = this.dialog.scrollHeight;
      }
    }
  }
  customElements.define('bridal-try-on', FittingRoom);
})();
