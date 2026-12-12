const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const effects = new WeakMap<Element, Animation>();

export function animate(
  element: Element,
  frames: Keyframe[],
  duration: number,
  delay = 0,
) {
  if (reduced.matches) return;
  effects.get(element)?.cancel();
  effects.set(
    element,
    element.animate(frames, {
      duration,
      delay,
      easing: "cubic-bezier(.22,.8,.32,1)",
      fill: "backwards",
    }),
  );
}

function addZoom(image: HTMLImageElement) {
  const button = document.createElement("button");
  button.className = "inspect";
  button.title = "Zoom in on a detail. Use arrow keys to pan.";
  button.setAttribute("aria-label", "Zoom screenshot. " + image.alt);
  button.setAttribute("aria-pressed", "false");
  image.before(button);
  button.append(image);
  let x = 50,
    y = 50;
  function origin(left: number, top: number) {
    x = Math.min(100, Math.max(0, left));
    y = Math.min(100, Math.max(0, top));
    image.style.transformOrigin = x + "% " + y + "%";
  }
  function point(event: MouseEvent) {
    const rect = button.getBoundingClientRect();
    origin(
      ((event.clientX - rect.left) * 100) / rect.width,
      ((event.clientY - rect.top) * 100) / rect.height,
    );
  }
  button.onclick = (event) => {
    const opening = button.ariaPressed !== "true";
    if (opening) {
      if (event.detail) point(event);
      else origin(50, 50);
    }
    button.ariaPressed = String(opening);
  };
  button.onpointermove = (event) => {
    if (event.pointerType === "mouse" && button.ariaPressed === "true")
      point(event);
  };
  button.onkeydown = (e) => {
    if (button.ariaPressed !== "true") return;
    switch (e.key) {
      case "Escape":
        button.ariaPressed = "false";
        break;
      case "ArrowRight":
        origin(x + 12, y);
        break;
      case "ArrowLeft":
        origin(x - 12, y);
        break;
      case "ArrowDown":
        origin(x, y + 12);
        break;
      case "ArrowUp":
        origin(x, y - 12);
        break;
      default:
        return;
    }
    e.preventDefault();
  };
}

export function initTour() {
  document
    .querySelectorAll<HTMLImageElement>(".tour figure img")
    .forEach(addZoom);
  const group = document.querySelector<HTMLElement>(".views")!;
  const views = Array.from(group.querySelectorAll("button"));
  const select = (button: HTMLButtonElement) => {
    group.style.setProperty("--left", button.offsetLeft + "px");
    group.style.setProperty("--size", button.offsetWidth + "px");
    for (const view of views) {
      const selected = view === button;
      const panel = document.getElementById(
        view.getAttribute("aria-controls")!,
      )!;
      view.setAttribute("aria-pressed", String(selected));
      if (selected && panel.hidden) {
        panel.hidden = false;
        animate(
          panel.querySelector("figcaption")!,
          [
            { opacity: 0.3, translate: "0 5px" },
            { opacity: 1, translate: "0 0" },
          ],
          180,
        );
        animate(
          panel.querySelector(".inspect")!,
          [
            { opacity: 0.5, scale: 0.99 },
            { opacity: 1, scale: 1 },
          ],
          260,
        );
      } else if (!selected) {
        panel.hidden = true;
        panel.querySelector<HTMLButtonElement>(".inspect")!.ariaPressed =
          "false";
      }
    }
  };
  for (const [index, button] of views.entries()) {
    button.onclick = () => select(button);
    button.onkeydown = (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const shift = event.key === "ArrowRight" ? 1 : -1;
      const next = views[(index + shift + views.length) % views.length];
      next.focus();
      select(next);
    };
  }
  const resize = new ResizeObserver(() =>
    select(group.querySelector('[aria-pressed="true"]')!),
  );
  resize.observe(group);
  select(views[0]);
}
