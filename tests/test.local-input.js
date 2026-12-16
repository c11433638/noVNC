import UI from '../app/ui.js';
import Keyboard from '../core/input/keyboard.js';
import RFB from '../core/rfb.js';
import KeyTable from '../core/input/keysym.js';
import keysyms from '../core/input/keysymdef.js';
import { isTouchDevice } from '../core/util/browser.js';

describe('Local input method', function () {
    let clock;
    let input;
    let preedit;
    let keyboardButton;
    let previousRfb;
    let previousSameOrigin;
    let fetchStub;
    let sends;

    beforeEach(function () {
        clock = sinon.useFakeTimers();
        previousRfb = UI.rfb;
        previousSameOrigin = UI.sameOriginConnection;
        UI.sameOriginConnection = false;
        UI.pacedTextPending = null;
        fetchStub = null;
        sends = [];
        UI.rfb = {
            _pressedControlKeys: new Set(),
            sendKey: (keysym, code, down) => sends.push([keysym, code, down, Date.now()]),
            pasteText: sinon.stub().returns(false),
        };
        UI.pacedKeys = [];
        UI.pacedKeysTimer = null;
        UI.imeComposing = false;
        UI.imeCommitTimer = null;
        input = document.createElement('textarea');
        input.id = 'noVNC_keyboardinput';
        preedit = document.createElement('div');
        preedit.id = 'noVNC_ime_preedit';
        keyboardButton = document.createElement('button');
        keyboardButton.id = 'noVNC_keyboard_button';
        document.body.append(input, preedit, keyboardButton);
        UI.keyboardinputReset();
        sinon.stub(UI, 'getSetting').callThrough();
        UI.getSetting.withArgs('ime_input').returns(true);
        UI.getSetting.withArgs('ime_clipboard').returns(false);
        sinon.stub(UI, 'idleControlbar');
    });

    afterEach(function () {
        UI.rfb = previousRfb;
        UI.sameOriginConnection = previousSameOrigin;
        UI.pacedTextPending = null;
        if (fetchStub) fetchStub.restore();
        UI.pacedKeys = [];
        UI.pacedKeysTimer = null;
        UI.imeComposing = false;
        UI.imeCommitTimer = null;
        UI.getSetting.restore();
        UI.idleControlbar.restore();
        input.remove();
        preedit.remove();
        keyboardButton.remove();
        clock.restore();
    });

    function insert(text) {
        input.value += text;
        UI.keyInput({ target: input, isComposing: false });
    }

    function sentKeysyms() {
        return sends.map(event => event[0]);
    }

    function symbols(text) {
        return [...text].map(ch => keysyms.lookup(ch.codePointAt(0)));
    }

    describe('keyboard focus', function () {
        let container;
        let canvas;
        let mobileInput;
        let toolbarInput;
        let mobileKeys;
        let previousViewport;
        let previousConnected;

        beforeEach(function () {
            previousConnected = UI.connected;
            previousViewport = UI.fullViewport;
            UI.connected = true;
            UI.fullViewport = { w: 0, h: 0 };
            UI.mobileKeyboardOpen = false;
            container = document.createElement('div');
            container.id = 'noVNC_container';
            canvas = document.createElement('canvas');
            canvas.tabIndex = -1;
            mobileInput = document.createElement('textarea');
            mobileInput.id = 'noVNC_floating_keyboard';
            mobileInput.inputMode = 'text';
            toolbarInput = document.createElement('textarea');
            toolbarInput.id = 'noVNC_toolbar_keyboardinput';
            toolbarInput.inputMode = 'text';
            mobileKeys = document.createElement('div');
            mobileKeys.id = 'noVNC_mobile_keys';
            document.body.append(container, toolbarInput, mobileInput, mobileKeys);
            container.append(canvas);
            UI.rfb.focus = () => canvas.focus();
            UI.rfb.clickTextCursor = sinon.stub().returns(null);
            UI.rfb.setViewInset = sinon.stub();
            for (const editor of [input, mobileInput, toolbarInput]) {
                editor.addEventListener('focus', UI.onKeyboardInputFocus);
                editor.addEventListener('blur', UI.onKeyboardInputBlur);
                editor.addEventListener('input', UI.keyInput);
            }
            keyboardButton.addEventListener('click', UI.toggleVirtualKeyboard);
            for (const editor of [mobileInput, toolbarInput]) {
                editor.addEventListener('click', UI.mobileKeyboardClick);
            }
            UI.addImeInputHandlers();
        });

        afterEach(function () {
            mobileInput.blur();
            toolbarInput.blur();
            UI.connected = previousConnected;
            UI.fullViewport = previousViewport;
            UI.mobileKeyboardOpen = false;
            document.documentElement.classList.remove('noVNC_ime_input', 'noVNC_keyboard_open');
            container.remove();
            mobileInput.remove();
            toolbarInput.remove();
            mobileKeys.remove();
        });

        it('should compose from the remote screen with the keyboard button unselected', function () {
            UI.updateImeInput();
            expect(document.activeElement).to.equal(input);
            canvas.focus();
            canvas.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true, pointerType: isTouchDevice ? 'touch' : 'mouse',
                clientX: 20, clientY: 40,
            }));

            expect(document.activeElement).to.equal(input);
            expect(input.inputMode).to.equal(isTouchDevice ? 'none' : '');
            expect(input.style.left).to.equal('20px');
            expect(input.style.top).to.equal('40px');
            expect(UI.rfb.focusOnClick).to.equal(false);
            expect(keyboardButton.classList.contains('noVNC_selected')).to.equal(false);

            input.dispatchEvent(new CompositionEvent('compositionstart'));
            input.value += '你';
            input.dispatchEvent(new CompositionEvent('compositionend', { data: '你' }));
            input.dispatchEvent(new Event('input'));
            expect(sentKeysyms()).to.deep.equal(symbols('你'));

            UI.getSetting.withArgs('ime_input').returns(false);
            UI.updateImeInput();
            expect(document.activeElement).to.equal(canvas);
            expect(UI.rfb.focusOnClick).to.equal(true);
        });

        it('should restore local input when the on-screen keyboard closes', function () {
            if (!isTouchDevice) this.skip();
            UI.updateImeInput();
            expect(mobileInput.hidden).to.equal(false);
            keyboardButton.click();
            expect(document.activeElement).to.equal(toolbarInput);
            expect(toolbarInput.inputMode).to.equal('text');
            // The viewport event reports the keyboard open after focusing.
            UI.mobileKeyboardOpen = true;
            UI.updateFloatingKeyboard();
            expect(mobileInput.hidden).to.equal(true);
            expect(toolbarInput.hidden).to.equal(false);

            keyboardButton.click();
            expect(document.activeElement).to.equal(input);
            expect(input.inputMode).to.equal('none');
            expect(keyboardButton.classList.contains('noVNC_selected')).to.equal(false);
            expect(mobileInput.hidden).to.equal(false);
        });

        it('should keep the floating editor visible and focused while the keyboard is open', function () {
            if (!isTouchDevice) this.skip();
            UI.updateFloatingKeyboard();
            mobileInput.focus();
            UI.mobileKeyboardOpen = true;
            UI.updateFloatingKeyboard();
            expect(mobileInput.hidden).to.equal(false);
            expect(toolbarInput.hidden).to.equal(true);
            expect(document.activeElement).to.equal(mobileInput);
        });

        it('should let native taps focus the editors without canceling the touch', function () {
            if (!isTouchDevice) this.skip();
            UI.updateFloatingKeyboard();
            for (const editor of [mobileInput, toolbarInput]) {
                expect(editor.hidden).to.equal(false);
                const touch = new Event('touchend', { bubbles: true, cancelable: true });
                editor.dispatchEvent(touch);
                expect(touch.defaultPrevented).to.equal(false);
                editor.focus();
                editor.click();
                expect(document.activeElement).to.equal(editor);
            }
            expect(UI.rfb.clickTextCursor).to.have.been.calledOnce;
        });

        it('should reset the Android input buffer without dropping keyboard focus', function () {
            if (!isTouchDevice) this.skip();
            const platform = Object.getOwnPropertyDescriptor(navigator, 'platform');
            Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Linux' });
            try {
                mobileInput.focus();
                mobileInput.value = '';
                mobileInput.dispatchEvent(new Event('input'));
                expect(mobileInput.value).to.equal(UI.lastKeyboardinput);
                expect(document.activeElement).to.equal(mobileInput);
            } finally {
                if (platform) Object.defineProperty(navigator, 'platform', platform);
                else delete navigator.platform;
            }
        });

        it('should open during reconnect and discard input composed before the connection returns', function () {
            if (!isTouchDevice) this.skip();
            const rfb = UI.rfb;
            const { inhibitReconnect, reconnectAttempts } = UI;
            UI.getSetting.withArgs('view_only').returns(false);
            try {
                UI.connected = false;
                UI.rfb = undefined;
                UI.inhibitReconnect = false;
                UI.reconnectAttempts = 1;
                UI.updateFloatingKeyboard();
                expect(mobileInput.hidden).to.equal(false);
                mobileInput.focus();
                expect(document.activeElement).to.equal(mobileInput);

                mobileInput.value += 'a';
                mobileInput.dispatchEvent(new Event('input'));
                mobileInput.dispatchEvent(new CompositionEvent('compositionstart'));
                mobileInput.value += '你';

                UI.rfb = rfb;
                UI.connected = true;
                UI.updateImeInput();
                expect(document.activeElement).to.equal(mobileInput);
                expect(rfb.focusOnClick).to.equal(false);
                mobileInput.dispatchEvent(new CompositionEvent('compositionend', { data: '你' }));
                mobileInput.dispatchEvent(new Event('input'));
                expect(sends).to.be.empty;

                mobileInput.value += 'b';
                mobileInput.setSelectionRange(mobileInput.value.length, mobileInput.value.length);
                mobileInput.dispatchEvent(new Event('input'));
                expect(sentKeysyms()).to.deep.equal(symbols('b'));
            } finally {
                UI.rfb = rfb;
                UI.inhibitReconnect = inhibitReconnect;
                UI.reconnectAttempts = reconnectAttempts;
            }
        });

        it('should leave the focused editor enabled from the first reconnect attempt', function () {
            if (!isTouchDevice) this.skip();
            const sandbox = sinon.createSandbox();
            const { inhibitReconnect, reconnectAttempts, reconnectCallback } = UI;
            const update = UI.updateFloatingKeyboard;
            const visibility = [];
            sandbox.stub(UI, 'hideClipboardNotice');
            sandbox.stub(UI, 'showStatus');
            sandbox.stub(UI, 'updateLine');
            sandbox.stub(UI, 'updateVisualState').callsFake(update);
            sandbox.stub(UI, 'updateFloatingKeyboard').callsFake(() => {
                update();
                visibility.push([mobileInput.hidden, toolbarInput.disabled]);
            });
            UI.getSetting.withArgs('reconnect').returns(true);
            UI.getSetting.withArgs('reconnect_delay').returns(1000);
            UI.getSetting.withArgs('view_only').returns(false);
            try {
                UI.inhibitReconnect = false;
                UI.reconnectAttempts = 0;
                mobileInput.focus();

                UI.disconnectFinished({ detail: { clean: false } });

                expect(UI.reconnectAttempts).to.equal(1);
                expect(visibility).to.deep.equal([[false, false]]);
                expect(document.activeElement).to.equal(mobileInput);
            } finally {
                clearTimeout(UI.reconnectCallback);
                Object.assign(UI, { inhibitReconnect, reconnectAttempts, reconnectCallback });
                sandbox.restore();
            }
        });

        it('should send the mobile editing shortcuts with Control released after each key', function () {
            const shortcuts = { selectAll: 'a', cut: 'x', copy: 'c', paste: 'v' };
            for (const [action, character] of Object.entries(shortcuts)) {
                const button = document.createElement('button');
                button.dataset.key = action;
                mobileKeys.append(button);
                UI.mobileKeyClick({ target: button });
                expect(sends.splice(0).map(([keysym, code, down]) => [keysym, code, down])).to.deep.equal([
                    [KeyTable.XK_Control_L, 'ControlLeft', true],
                    [keysyms.lookup(character.codePointAt(0)), 'Key' + character.toUpperCase(), undefined],
                    [KeyTable.XK_Control_L, 'ControlLeft', false],
                ]);
            }
        });

        describe('Apple spacebar trackpad', function () {
            let platform;

            beforeEach(function () {
                if (!isTouchDevice) this.skip();
                platform = Object.getOwnPropertyDescriptor(navigator, 'platform');
                Object.defineProperty(navigator, 'platform', { configurable: true, value: 'iPhone' });
                mobileInput.focus();
                UI.mobileKeyboardOpen = true;
            });

            afterEach(function () {
                if (platform) Object.defineProperty(navigator, 'platform', platform);
                else delete navigator.platform;
            });

            it('should send horizontal and vertical movement from a caret change', function () {
                const first = mobileInput.selectionStart;
                const stride = mobileInput.value.indexOf('\n') + 1;
                mobileInput.setSelectionRange(first + 2, first + 2);
                clock.tick(60);
                mobileInput.setSelectionRange(first + stride + 1, first + stride + 1);
                clock.tick(60);

                expect(sentKeysyms()).to.deep.equal([
                    KeyTable.XK_Right, KeyTable.XK_Right, KeyTable.XK_Down, KeyTable.XK_Left,
                ]);
            });

            it('should type and delete at the moved caret without sending the placeholder text', function () {
                const position = mobileInput.selectionStart - 2;
                mobileInput.setSelectionRange(position, position);
                UI.syncMobileCaret();
                mobileInput.setRangeText('字', position, position, 'end');
                UI.keyInput({ target: mobileInput });
                clock.tick(UI.pacedKeyDelay);
                mobileInput.setRangeText('', position, position + 1, 'end');
                UI.keyInput({ target: mobileInput });

                expect(sentKeysyms()).to.deep.equal([
                    KeyTable.XK_Left, KeyTable.XK_Left, ...symbols('字'), KeyTable.XK_BackSpace,
                ]);
            });
        });
    });

    for (const queuedText of [false, true]) {
        it(`should fix remote Caps Lock before Mac shortcuts${queuedText ? ' queued behind text' : ''}`, function () {
            const original = Object.getOwnPropertyDescriptor(window, 'navigator');
            const send = sinon.stub(RFB.messages, 'keyEvent');
            const keyboard = new Keyboard(input);
            Object.defineProperty(window, 'navigator', { value: { platform: 'Mac' } });
            Object.assign(UI.rfb, {
                _rfbConnectionState: 'connected',
                _remoteCapsLock: true,
                _remoteNumLock: true,
                _syncLockState: RFB.prototype._syncLockState,
                sendKey: RFB.prototype.sendKey,
            });
            keyboard.macShortcuts = true;
            keyboard.onkeyevent = UI.keyEvent;
            keyboard.grab();
            try {
                if (queuedText) {
                    UI.getSetting.withArgs('ime_clipboard').returns(true);
                    UI.rfb.pasteText.returns(true);
                    insert('中文');
                }
                input.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'Meta', code: 'MetaLeft', metaKey: true,
                }));
                for (const key of ['a', 'c']) {
                    input.dispatchEvent(new KeyboardEvent('keydown', {
                        key, code: `Key${key.toUpperCase()}`, metaKey: true,
                    }));
                }
                input.dispatchEvent(new KeyboardEvent('keyup', {
                    key: 'Meta', code: 'MetaLeft',
                }));
                if (queuedText) {
                    expect(send).to.not.have.been.called;
                    expect(UI.rfb._remoteCapsLock).to.equal(true);
                    clock.tick(UI.textPasteDelay);
                }
                expect(send.args.map(args => args.slice(1))).to.deep.equal([
                    [KeyTable.XK_Caps_Lock, 1], [KeyTable.XK_Caps_Lock, 0],
                    [KeyTable.XK_Control_L, 1],
                    [0x61, 1], [0x61, 0], [0x63, 1], [0x63, 0],
                    [KeyTable.XK_Control_L, 0],
                ]);
                // macOS does not report Num Lock; it must stay unknown.
                expect(UI.rfb._remoteNumLock).to.equal(true);
            } finally {
                keyboard.ungrab();
                send.restore();
                Object.defineProperty(window, 'navigator', original);
            }
        });
    }

    it('should not change remote locks for generated text or toolbar keys', function () {
        const send = sinon.stub(RFB.messages, 'keyEvent');
        Object.assign(UI.rfb, {
            _rfbConnectionState: 'connected',
            _remoteCapsLock: true,
            _remoteNumLock: true,
            _syncLockState: RFB.prototype._syncLockState,
            sendKey: RFB.prototype.sendKey,
        });
        try {
            insert('中文');
            UI.sendKey(KeyTable.XK_Tab, 'Tab');
            clock.tick(UI.pacedKeyDelay * 2);

            expect(send.args.map(args => args[1])).to.deep.equal([
                ...symbols('中中'), ...symbols('文文'), KeyTable.XK_Tab, KeyTable.XK_Tab,
            ]);
            expect(UI.rfb._remoteCapsLock).to.equal(true);
            expect(UI.rfb._remoteNumLock).to.equal(true);
        } finally {
            send.restore();
        }
    });

    for (const controlAlreadySent of [false, true]) {
        it(`should send a Ctrl+V chord when Windows Ctrl is ${controlAlreadySent ? 'already sent' : 'waiting'}`, function () {
            const original = Object.getOwnPropertyDescriptor(window, 'navigator');
            Object.defineProperty(window, 'navigator', { value: { platform: 'Win32' } });
            const connected = UI.connected;
            const send = sinon.stub(RFB.messages, 'keyEvent');
            Object.assign(UI.rfb, {
                _rfbConnectionState: 'connected',
                viewOnly: false,
                sendKey: RFB.prototype.sendKey,
            });
            Object.defineProperty(UI.rfb, 'controlKeyDown',
                                  Object.getOwnPropertyDescriptor(RFB.prototype, 'controlKeyDown'));
            UI.connected = true;
            UI.sameOriginConnection = true;
            const keyboard = new Keyboard(input);
            keyboard.onkeyevent = (keysym, code, down) => UI.rfb.sendKey(keysym, code, down);
            try {
                keyboard._handleKeyDown(new KeyboardEvent('keydown', {
                    key: 'Control', code: 'ControlLeft', location: 1, ctrlKey: true,
                }));
                if (controlAlreadySent) clock.tick(100);
                expect(UI.rfb.controlKeyDown).to.equal(controlAlreadySent);

                UI.pasteRemote(UI.rfb);

                const expected = [[KeyTable.XK_Control_L, 1], [KeyTable.XK_v, 1], [KeyTable.XK_v, 0]];
                if (!controlAlreadySent) expected.push([KeyTable.XK_Control_L, 0]);
                expect(send.args.map(([, key, down]) => [key, down])).to.deep.equal(expected);
                expect(UI.rfb.controlKeyDown).to.equal(controlAlreadySent);
            } finally {
                keyboard._allKeysUp();
                send.restore();
                UI.connected = connected;
                Object.defineProperty(window, 'navigator', original);
            }
        });
    }

    it('should pace a whole committed phrase and keep Enter after it', function () {
        UI.rfb.pasteText.returns(true);
        insert('你好世界');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        UI.keyEvent(KeyTable.XK_Return, 'Enter', false);

        expect(sentKeysyms()).to.deep.equal(symbols('你'));
        clock.tick(UI.pacedKeyDelay * 4);

        expect(sentKeysyms()).to.deep.equal([
            ...symbols('你好世界'), KeyTable.XK_Return, KeyTable.XK_Return,
        ]);
        expect(sends.slice(0, 4).map(event => event[3])).to.deep.equal([
            0, UI.pacedKeyDelay, UI.pacedKeyDelay * 2, UI.pacedKeyDelay * 3,
        ]);
        expect(UI.rfb.pasteText).to.not.have.been.called;
    });

    it('should type mixed Unicode commits without using an available clipboard', function () {
        UI.rfb.pasteText.returns(true);
        insert('你好😀abc');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        clock.tick(UI.pacedKeyDelay * 3);

        expect(sentKeysyms()).to.deep.equal([...symbols('你好😀abc'), KeyTable.XK_Return]);
        expect(UI.rfb.pasteText).to.not.have.been.called;
    });

    it('should wait for clipboard-free gateway input before sending Enter', async function () {
        UI.sameOriginConnection = true;
        let complete;
        fetchStub = sinon.stub(window, 'fetch').returns(new Promise((resolve) => { complete = resolve; }));
        insert('你好😀');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        expect(sends).to.be.empty;
        expect(JSON.parse(fetchStub.firstCall.args[1].body)).to.deep.equal({ text: '你好😀' });
        complete({ ok: true, status: 200, json: async () => ({ typed: true }) });
        await UI.pacedTextPending;
        await Promise.resolve();
        expect(sentKeysyms()).to.deep.equal([KeyTable.XK_Return]);
        expect(UI.rfb.pasteText).to.not.have.been.called;
    });

    it('should fall back to Unicode keys when the gateway lacks text input', async function () {
        UI.sameOriginConnection = true;
        fetchStub = sinon.stub(window, 'fetch').resolves({ ok: false, status: 501 });
        insert('你好');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        await UI.pacedTextPending;
        await Promise.resolve();
        clock.tick(UI.pacedKeyDelay * 2);
        expect(sentKeysyms()).to.deep.equal([...symbols('你好'), KeyTable.XK_Return]);
        expect(UI.rfb.pasteText).to.not.have.been.called;
    });

    it('should drop queued text and show a gateway error for three seconds', async function () {
        UI.sameOriginConnection = true;
        fetchStub = sinon.stub(window, 'fetch').rejects(new Error('Connection lost'));
        const status = document.createElement('div');
        status.id = 'noVNC_status';
        document.body.append(status);
        const previousStatusTimeout = UI.statusTimeout;
        UI.statusTimeout = null;
        try {
            insert('你好');
            UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
            await UI.pacedTextPending.catch(() => {});
            await Promise.resolve();
            expect(sends).to.be.empty;
            expect(UI.pacedKeys).to.be.empty;
            expect(status.classList.contains('noVNC_status_error')).to.equal(true);
            clock.tick(2999);
            expect(status.classList.contains('noVNC_open')).to.equal(true);
            clock.tick(1);
            expect(status.classList.contains('noVNC_open')).to.equal(false);
        } finally {
            UI.hideStatus();
            UI.statusTimeout = previousStatusTimeout;
            status.remove();
        }
    });

    it('should ignore local input in view-only mode', function () {
        UI.sameOriginConnection = true;
        UI.rfb.viewOnly = true;
        fetchStub = sinon.stub(window, 'fetch');
        insert('中文');
        expect(fetchStub).to.not.have.been.called;
        expect(sends).to.be.empty;
        expect(UI.rfb.pasteText).to.not.have.been.called;
    });

    it('should paste complete Unicode commits and serialize the following key', function () {
        UI.getSetting.withArgs('ime_clipboard').returns(true);
        UI.rfb.pasteText.returns(true);
        insert('你好😀');
        insert('世界');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);

        expect(UI.rfb.pasteText).to.have.been.calledOnceWithExactly('你好😀');
        expect(sends).to.be.empty;
        clock.tick(UI.textPasteDelay);
        expect(UI.rfb.pasteText).to.have.been.calledWithExactly('世界');
        expect(sends).to.be.empty;
        clock.tick(UI.textPasteDelay);
        expect(sentKeysyms()).to.deep.equal([KeyTable.XK_Return]);
    });

    it('should combine consecutive queued commits without crossing editing keys', function () {
        UI.getSetting.withArgs('ime_clipboard').returns(true);
        UI.rfb.pasteText.returns(true);
        insert('你');
        insert('好');
        insert('世界');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        insert('下一行');
        clock.tick(UI.textPasteDelay * 3);

        expect(UI.rfb.pasteText.args).to.deep.equal([['你'], ['好世界'], ['下一行']]);
        expect(sentKeysyms()).to.deep.equal([KeyTable.XK_Return]);
    });

    it('should fall back to paced Unicode when clipboard compatibility is unavailable', function () {
        UI.getSetting.withArgs('ime_clipboard').returns(true);
        insert('你好😀');
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        clock.tick(UI.pacedKeyDelay * 3);

        expect(UI.rfb.pasteText).to.have.been.calledOnceWithExactly('你好😀');
        expect(sentKeysyms()).to.deep.equal([...symbols('你好😀'), KeyTable.XK_Return]);
    });

    it('should honor disabling compatibility for text queued behind a paste', function () {
        UI.getSetting.withArgs('ime_clipboard').returns(true);
        UI.rfb.pasteText.returns(true);
        insert('你');
        insert('好😀');
        UI.getSetting.withArgs('ime_clipboard').returns(false);
        clock.tick(UI.textPasteDelay + UI.pacedKeyDelay * 2);

        expect(UI.rfb.pasteText).to.have.been.calledOnceWithExactly('你');
        expect(sentKeysyms()).to.deep.equal(symbols('好😀'));
    });

    it('should keep the interval between separately committed characters', function () {
        insert('你');
        clock.tick(5);
        insert('好');

        expect(sentKeysyms()).to.deep.equal(symbols('你'));
        clock.tick(UI.pacedKeyDelay - 5);
        expect(sentKeysyms()).to.deep.equal(symbols('你好'));
    });

    it('should ignore preedit even when input lacks isComposing', function () {
        const baseline = input.value;
        UI.imeCompositionStart({ target: input, data: '' });
        input.value += 'nihao';
        UI.keyInput({ target: input });
        UI.keyEvent(KeyTable.XK_Return, 'Enter', false);

        expect(UI.lastKeyboardinput).to.equal(baseline);
        expect(sentKeysyms()).to.deep.equal([KeyTable.XK_Return]);
        input.value = baseline + '你好';
        UI.imeCompositionEnd({ target: input });
        UI.keyInput({ target: input, isComposing: false });
        clock.tick(UI.pacedKeyDelay * 2);

        expect(sentKeysyms()).to.deep.equal([KeyTable.XK_Return, ...symbols('你好')]);
    });

    for (const finalInputBeforeEnd of [true, false]) {
        it(`should commit once when final input ${finalInputBeforeEnd ? 'precedes' : 'follows'} compositionend`, function () {
            const baseline = input.value;
            UI.imeCompositionStart({ target: input, data: '' });
            input.value += 'ni';
            UI.keyInput({ target: input, isComposing: true });
            if (finalInputBeforeEnd) {
                input.value = baseline + '你好';
                UI.keyInput({ target: input, isComposing: false });
            }
            UI.imeCompositionEnd({ target: input, data: '你好' });
            if (!finalInputBeforeEnd) {
                input.value = baseline + '你好';
                UI.keyInput({ target: input, isComposing: false });
            }
            clock.tick(UI.pacedKeyDelay * 3);

            expect(sentKeysyms()).to.deep.equal(symbols('你好'));
        });
    }

    it('should send a composition without a final input event before the next key', function () {
        UI.imeCompositionStart({ target: input, data: '' });
        UI.imeCompositionEnd({ target: input, data: '你好' });
        UI.keyEvent(KeyTable.XK_Return, 'Enter', true);
        clock.tick(UI.pacedKeyDelay * 2);

        expect(sentKeysyms()).to.deep.equal([...symbols('你好'), KeyTable.XK_Return]);
    });

    it('should send a commit reported only by compositionend', function () {
        UI.imeCompositionStart({ target: input, data: '' });
        UI.imeCompositionEnd({ target: input, data: '你好' });
        clock.tick(UI.pacedKeyDelay * 2);

        expect(sentKeysyms()).to.deep.equal(symbols('你好'));
    });

    it('should cancel composition without deleting remote text', function () {
        const baseline = input.value;
        UI.imeCompositionStart({ target: input, data: '' });
        input.value += 'nihao';
        UI.keyInput({ target: input, isComposing: true });
        input.value = baseline;
        UI.imeCompositionEnd({ target: input, data: '' });
        clock.tick(1);

        expect(sends).to.be.empty;
    });

    it('should replace an emoji without splitting its surrogate pair', function () {
        insert('😀');
        clock.tick(UI.pacedKeyDelay);
        input.value = input.value.slice(0, -2) + '😃';
        UI.keyInput({ target: input });
        clock.tick(UI.pacedKeyDelay);

        expect(sentKeysyms()).to.deep.equal([
            ...symbols('😀'), KeyTable.XK_BackSpace, ...symbols('😃'),
        ]);
    });

    it('should keep toolbar keys behind queued text', function () {
        insert('中文');
        UI.sendKey(KeyTable.XK_Tab, 'Tab');
        clock.tick(UI.pacedKeyDelay * 2);

        expect(sentKeysyms()).to.deep.equal([...symbols('中文'), KeyTable.XK_Tab]);
    });
});
