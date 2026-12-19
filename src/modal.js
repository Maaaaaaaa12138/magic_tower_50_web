const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export class ModalManager {
  constructor({ root, card, title, body, actions, closeButton }) {
    this.root = root;
    this.card = card;
    this.titleEl = title;
    this.bodyEl = body;
    this.actionsEl = actions;
    this.closeButton = closeButton;
    this.mode = null;
    this.dismissible = false;
    this.onDismiss = null;
    this.restoreFocus = null;
    this.dialogLines = [];
    this.dialogIndex = 0;
    this.dialogFinish = null;

    this.closeButton.addEventListener('click', () => this.dismiss());
    this.root.addEventListener('mousedown', (event) => {
      if (event.target === this.root && this.dismissible) this.dismiss();
    });
    document.addEventListener('keydown', (event) => this.handleKeydown(event));
  }

  isOpen() {
    return this.mode != null;
  }

  _prepare({ mode, title, dismissible = true, onDismiss = null, className = '' }) {
    if (!this.mode) this.restoreFocus = document.activeElement;
    this.mode = mode;
    this.dismissible = dismissible;
    this.onDismiss = onDismiss;
    this.titleEl.textContent = title;
    this.bodyEl.replaceChildren();
    this.actionsEl.replaceChildren();
    this.closeButton.hidden = !dismissible;
    this.card.className = `modal-card ${className}`.trim();
    this.root.hidden = false;
    document.body.classList.add('modal-open');
  }

  _focusFirst() {
    const target = this.actionsEl.querySelector(FOCUSABLE) ?? this.bodyEl.querySelector(FOCUSABLE) ?? this.closeButton;
    requestAnimationFrame(() => target?.focus());
  }

  showDialog(lines, onAcknowledged) {
    this.dialogLines = Array.isArray(lines) && lines.length > 0 ? lines.map(String) : ['……'];
    this.dialogIndex = 0;
    this.dialogFinish = onAcknowledged;
    this._prepare({
      mode: 'dialog',
      title: '魔塔纪事',
      dismissible: false,
      className: 'dialog-modal',
    });
    this._renderDialog();
  }

  _renderDialog() {
    this.bodyEl.replaceChildren();
    const text = document.createElement('p');
    text.className = 'dialog-text';
    text.textContent = this.dialogLines[this.dialogIndex];
    this.bodyEl.append(text);
    const meta = document.createElement('div');
    meta.className = 'dialog-progress';
    meta.textContent = `${this.dialogIndex + 1} / ${this.dialogLines.length}`;
    this.bodyEl.append(meta);
    this.actionsEl.replaceChildren();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-primary';
    button.textContent = this.dialogIndex === this.dialogLines.length - 1 ? '完成' : '继续';
    button.addEventListener('click', () => this.advanceDialog());
    this.actionsEl.append(button);
    this._focusFirst();
  }

  advanceDialog() {
    if (this.mode !== 'dialog') return;
    if (this.dialogIndex < this.dialogLines.length - 1) {
      this.dialogIndex += 1;
      this._renderDialog();
      return;
    }
    const finish = this.dialogFinish;
    this._closeInternal(false);
    finish?.();
  }

  showChoice({ title, body, options }, onSelect, className = '') {
    this._prepare({ mode: 'choice', title, dismissible: false, className });
    const message = document.createElement('p');
    message.className = 'choice-copy';
    message.textContent = body;
    this.bodyEl.append(message);
    options.forEach((label, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = index === 0 ? 'btn btn-primary btn-wide' : 'btn btn-wide';
      button.textContent = label;
      button.addEventListener('click', () => {
        this._closeInternal(false);
        onSelect(index);
      });
      this.actionsEl.append(button);
    });
    this._focusFirst();
  }

  showPanel({ title, content, actions = [], dismissible = true, onDismiss = null, className = '' }) {
    this._prepare({ mode: 'panel', title, dismissible, onDismiss, className });
    if (content instanceof Node) this.bodyEl.append(content);
    else {
      const paragraph = document.createElement('p');
      paragraph.className = 'choice-copy';
      paragraph.textContent = String(content ?? '');
      this.bodyEl.append(paragraph);
    }
    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${action.variant ? `btn-${action.variant}` : ''}`.trim();
      button.textContent = action.label;
      button.disabled = Boolean(action.disabled);
      button.addEventListener('click', () => action.onClick?.());
      this.actionsEl.append(button);
    }
    this._focusFirst();
  }

  dismiss() {
    if (!this.isOpen() || !this.dismissible) return;
    const callback = this.onDismiss;
    this._closeInternal(true);
    callback?.();
  }

  _closeInternal(invokedDismiss) {
    const restore = this.restoreFocus;
    this.root.hidden = true;
    this.mode = null;
    this.dismissible = false;
    this.onDismiss = null;
    this.dialogFinish = null;
    document.body.classList.remove('modal-open');
    this.bodyEl.replaceChildren();
    this.actionsEl.replaceChildren();
    this.restoreFocus = null;
    if (restore instanceof HTMLElement && document.contains(restore)) {
      requestAnimationFrame(() => restore.focus());
    } else if (!invokedDismiss) {
      requestAnimationFrame(() => document.getElementById('board-canvas')?.focus());
    }
  }

  handleKeydown(event) {
    if (!this.isOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (this.dismissible) this.dismiss();
      else if (this.mode === 'dialog') this.advanceDialog();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...this.card.querySelectorAll(FOCUSABLE)].filter((node) => !node.hidden && node.offsetParent !== null);
    if (focusable.length === 0) {
      event.preventDefault();
      this.card.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!this.card.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
