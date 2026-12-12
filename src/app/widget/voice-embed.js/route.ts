/**
 * Загрузчик голосового веб-виджета для сайтов клиентов:
 * <script src="https://<платформа>/widget/voice-embed.js" data-agent="<agentId>" async></script>
 *
 * Создаёт fixed-iframe с /widget/voice/<agentId> с разрешением allow="microphone; autoplay"
 * и меняет его размер по postMessage: в свёрнутом состоянии — компактная кнопка/сфера в углу,
 * при клике раскрывается в карточку 404x580 (не полноэкранный оверлей).
 */
const VOICE_EMBED_SCRIPT = `(function () {
  var script = document.currentScript;
  var agent = script && script.getAttribute("data-agent");
  if (!agent) return;
  var registry = (window.__strikeVoiceWidgets = window.__strikeVoiceWidgets || {});
  if (registry[agent]) return;
  registry[agent] = true;

  var origin = new URL(script.src).origin;
  var positions = ["bottom-right", "bottom-left", "bottom-center"];
  var position = "bottom-right";
  var open = false;
  var hasLabel = true;
  var hookVisible = false;
  var frame = document.createElement("iframe");
  var style = frame.style;

  frame.src =
    origin +
    "/widget/voice/" +
    encodeURIComponent(agent) +
    "?embedOrigin=" +
    encodeURIComponent(window.location.origin);
  frame.title = "Голосовой ассистент";
  frame.setAttribute("allow", "microphone; autoplay");
  frame.allow = "microphone; autoplay";
  frame.setAttribute("allowtransparency", "true");
  style.position = "fixed";
  style.zIndex = "2147483001";
  style.border = "0";
  style.margin = "0";
  style.padding = "0";
  style.background = "transparent";
  style.colorScheme = "dark";
  style.opacity = "0";
  style.pointerEvents = "none";
  style.transition = "opacity .2s ease";

  function layout() {
    var narrow = window.innerWidth < 440;
    var gap = "8px";
    if (open) {
      style.width = narrow ? "calc(100vw - 16px)" : "min(416px, calc(100vw - 16px))";
      style.height = "min(604px, calc(100dvh - 16px))";
    } else if (hookVisible) {
      style.width = narrow ? "calc(100vw - 16px)" : "352px";
      style.height = "240px";
    } else {
      style.width = hasLabel ? "280px" : "84px";
      style.height = "84px";
    }
    style.top = "auto";
    style.bottom = gap;
    style.left = "auto";
    style.right = "auto";
    style.transform = "none";
    if (open && narrow) {
      style.left = "8px";
    } else if (position === "bottom-left") {
      style.left = gap;
    } else if (position === "bottom-center") {
      style.left = "50%";
      style.transform = "translateX(-50%)";
    } else {
      style.right = gap;
    }
  }

  window.addEventListener("message", function (event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    var data = event.data;
    if (!data || data.source !== "strike-voice-widget") return;
    if (positions.indexOf(data.position) !== -1) position = data.position;
    if (typeof data.hasLabel === "boolean") hasLabel = data.hasLabel;
    if (typeof data.hookVisible === "boolean") hookVisible = data.hookVisible;
    if (data.type === "open") {
      open = true;
      hookVisible = false;
    }
    if (data.type === "close") open = false;
    if (data.type === "ready") {
      style.opacity = "1";
      style.pointerEvents = "auto";
    }
    layout();
  });

  window.addEventListener("resize", layout);
  layout();

  function mount() {
    document.body.appendChild(frame);
  }
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();
`;

export function GET() {
  return new Response(VOICE_EMBED_SCRIPT, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
