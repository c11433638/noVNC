/*
 * noVNC: HTML5 VNC client
 * Copyright (C) 2018 The noVNC authors
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * See README.md for usage and integration instructions.
 */

/*
 * Cross-browser event and position routines
 */

import { isTouchDevice } from './browser.js';

export function getPointerEvent(e) {
    return e.changedTouches ? e.changedTouches[0] : e.touches ? e.touches[0] : e;
}

export function stopEvent(e) {
    e.stopPropagation();
    e.preventDefault();
}

// Emulate Element.setCapture() when not supported
let _captureRecursion = false;
let _elementForUnflushedEvents = null;
let _onCaptureCancel = null;
document.captureElement = null;
function _captureProxy(e) {
    // Recursion protection as we'll see our own event
    if (_captureRecursion) return;

    // Clone the event as we cannot dispatch an already dispatched event
    const newEv = new e.constructor(e.type, e);

    _captureRecursion = true;
    if (document.captureElement) {
        document.captureElement.dispatchEvent(newEv);
    } else {
        _elementForUnflushedEvents.dispatchEvent(newEv);
    }
    _captureRecursion = false;

    // Avoid double events
    e.stopPropagation();

    // Respect the wishes of the redirected event handlers
    if (newEv.defaultPrevented) {
        e.preventDefault();
    }

    // Implicitly release the capture on button release
    if (e.type === "mouseup") {
        releaseCapture();
    }
}

// Follow cursor style of target element
function _capturedElemChanged() {
    const proxyElem = document.getElementById("noVNC_mouse_capture_elem");
    proxyElem.style.cursor = window.getComputedStyle(document.captureElement).cursor;
}

function _cancelCapture() {
    const onCancel = _onCaptureCancel;
    releaseCapture();
    onCancel?.();
}

function _captureVisibilityChanged() {
    if (document.hidden) _cancelCapture();
}

const _captureObserver = new MutationObserver(_capturedElemChanged);

export function setCapture(target, onCancel) {
    // Release any previous capture before moving it to a new target.
    releaseCapture();
    if (target.setCapture) {

        target.setCapture();
        document.captureElement = target;
        window.addEventListener('mouseup', releaseCapture);
    } else {
        let proxyElem = document.getElementById("noVNC_mouse_capture_elem");

        if (proxyElem === null) {
            proxyElem = document.createElement("div");
            proxyElem.id = "noVNC_mouse_capture_elem";
            proxyElem.style.position = "fixed";
            proxyElem.style.top = "0px";
            proxyElem.style.left = "0px";
            proxyElem.style.width = "100%";
            proxyElem.style.height = "100%";
            proxyElem.style.zIndex = 10000;
            proxyElem.style.display = "none";
            document.body.appendChild(proxyElem);
        }

        document.captureElement = target;

        // Track cursor and get initial cursor
        _captureObserver.observe(target, {attributes: true});
        _capturedElemChanged();

        // Mobile browsers can lose the matching mouseup. Keep the proxy
        // out of touch hit-testing so the next tap reaches the real control.
        proxyElem.style.display = isTouchDevice ? "none" : "";

        window.addEventListener('mousemove', _captureProxy, true);
        window.addEventListener('mouseup', _captureProxy, true);
        window.addEventListener('contextmenu', _captureProxy, true);
    }
    _onCaptureCancel = onCancel;
    window.addEventListener('blur', _cancelCapture);
    window.addEventListener('pagehide', _cancelCapture);
    window.addEventListener('pointercancel', _cancelCapture, true);
    window.addEventListener('touchstart', _cancelCapture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', _captureVisibilityChanged);
}

export function releaseCapture() {
    if (!document.captureElement) return;
    _onCaptureCancel = null;
    if (document.releaseCapture) {

        document.releaseCapture();
        document.captureElement = null;
        window.removeEventListener('mouseup', releaseCapture);

    } else {
        // There might be events already queued. The event proxy needs
        // access to the captured element for these queued events.
        // E.g. contextmenu (right-click) in Microsoft Edge
        //
        // Before removing the capturedElem pointer we save it to a
        // temporary variable that the unflushed events can use.
        _elementForUnflushedEvents = document.captureElement;
        document.captureElement = null;

        _captureObserver.disconnect();

        const proxyElem = document.getElementById("noVNC_mouse_capture_elem");
        proxyElem.style.display = "none";

        window.removeEventListener('mousemove', _captureProxy, true);
        window.removeEventListener('mouseup', _captureProxy, true);
        window.removeEventListener('contextmenu', _captureProxy, true);
    }
    window.removeEventListener('blur', _cancelCapture);
    window.removeEventListener('pagehide', _cancelCapture);
    window.removeEventListener('pointercancel', _cancelCapture, true);
    window.removeEventListener('touchstart', _cancelCapture, true);
    document.removeEventListener('visibilitychange', _captureVisibilityChanged);
}
