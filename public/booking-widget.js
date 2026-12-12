// SyncSpace booking widget. Add to any website:
//   <button data-syncspace-book="your-slug">Book a time</button>
//   <script src="https://YOUR-SYNCSPACE-SITE/booking-widget.js" async></script>
// Clicking the button opens the booking page in a pop-up. (Add data-mode="page" to open it in a new tab.)
(function () {
  var origin = new URL(document.currentScript ? document.currentScript.src : location.href).origin;
  function close(o) {
    document.removeEventListener("keydown", o.esc);
    o.el.remove();
    document.body.style.overflow = o.prev;
  }
  function open(slug) {
    var el = document.createElement("div");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px";
    var box = document.createElement("div");
    box.style.cssText = "position:relative;width:100%;max-width:680px;height:min(760px,100%);background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.4)";
    var frame = document.createElement("iframe");
    frame.src = origin + "/book/" + encodeURIComponent(slug) + "?embed=1";
    frame.title = "Book a time";
    frame.style.cssText = "border:0;width:100%;height:100%;background:#011627";
    var x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.textContent = "\u00d7";
    x.style.cssText = "position:absolute;top:8px;right:10px;width:34px;height:34px;border:0;border-radius:50%;font-size:22px;line-height:1;cursor:pointer;background:rgba(0,0,0,.45);color:#fff";
    box.appendChild(frame);
    box.appendChild(x);
    el.appendChild(box);
    var o = { el: el, prev: document.body.style.overflow };
    o.esc = function (e) { if (e.key === "Escape") close(o); };
    x.onclick = function () { close(o); };
    el.addEventListener("mousedown", function (e) { if (e.target === el) close(o); });
    document.addEventListener("keydown", o.esc);
    document.body.style.overflow = "hidden";
    document.body.appendChild(el);
    x.focus();
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target.closest("[data-syncspace-book]") : null;
    if (!t) return;
    e.preventDefault();
    var slug = t.getAttribute("data-syncspace-book");
    if (t.getAttribute("data-mode") === "page") window.open(origin + "/book/" + encodeURIComponent(slug), "_blank");
    else open(slug);
  });
})();
