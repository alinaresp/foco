// Foco en la web (FLUJO §12): una sola sesión compartida por todas las pestañas, el tiempo del
// servidor aunque el equipo tenga otra hora (adv.pomodoro.clock-skew-client), el aviso único al llegar
// a cero, los ajustes, las estadísticas y su CSV.
import type { APIResponse, BrowserContext, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { linkFromMailbox, noonZone, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { sql } from "./support/sql";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

interface Status {
  session: { plannedMinutes: number; elapsedMs: number } | null;
}

const counter = (page: Page) => page.getByTestId("contador");
const seconds = (text: string) => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** Cuánto se aparta lo que muestra `page` de lo que dice el servidor, en segundos. */
async function drift(page: Page): Promise<number> {
  const { session } = await query<Status>(page, "focus.status");
  const shown = seconds((await counter(page).textContent()) ?? "");
  return Math.abs(shown - (session!.plannedMinutes * 60 - session!.elapsedMs / 1000));
}

/** Los avisos y las notas que llegan a la salida de audio en cualquier pestaña del contexto, en orden. */
async function heard(context: BrowserContext) {
  const notices: string[] = [];
  const notes: number[] = [];
  await context.exposeFunction("focoNotice", (title: string) => void notices.push(title));
  await context.exposeFunction("focoNote", (frequency: number) => void notes.push(frequency));
  await context.addInitScript(() => {
    const told = globalThis as unknown as {
      focoNotice(title: string): Promise<void>;
      focoNote(frequency: number): Promise<void>;
    };
    // Como Chrome en Android: con permiso, pero solo desde un service worker.
    class Refused {
      static permission = "granted";
      constructor() {
        throw new TypeError("Illegal constructor");
      }
    }
    Object.defineProperty(globalThis, "Notification", { value: Refused });
    ServiceWorkerRegistration.prototype.showNotification = (title) => told.focoNotice(title);
    // Lo que va a la salida pasa también por aquí, donde se mira qué suena: una nota sin conectar, o con
    // el volumen a cero, no cuenta.
    // Cada mirada abarca más de medio segundo: una nota no se pierde si la página va cargada.
    const outputs = new WeakMap<BaseAudioContext, AnalyserNode>();
    const output = (audio: BaseAudioContext) => {
      const known = outputs.get(audio);
      if (known !== undefined) return known;
      const made = new AnalyserNode(audio, { fftSize: 32_768, smoothingTimeConstant: 0 });
      outputs.set(audio, made);
      return made;
    };
    const connect = AudioNode.prototype.connect as (
      this: AudioNode,
      ...args: unknown[]
    ) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] === this.context.destination) connect.call(this, output(this.context));
      return connect.apply(this, args);
    } as typeof AudioNode.prototype.connect;
    const play = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      play.call(this, when);
      const frequency = this.frequency.value;
      const analyser = output(this.context);
      const levels = new Float32Array(analyser.frequencyBinCount);
      const bin = Math.round((frequency * analyser.fftSize) / this.context.sampleRate);
      let looks = 0;
      const look = setInterval(() => {
        analyser.getFloatFrequencyData(levels);
        const sounds = levels[bin]! > -50;
        if (sounds) void told.focoNote(frequency);
        if (sounds || (looks += 1) === 100) clearInterval(look);
      }, 20);
    };
  });
  return { notices, notes };
}

async function check(page: Page, where: string) {
  expect(await violations(page), where).toEqual([]);
  expect(await textOutsideCatalog(page), where).toEqual([]);
}

test("una sesión de foco compartida: iniciar, pausar, detener, descansar y terminar sola", async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const { notices, notes } = await heard(context);
  // Un foco cuenta en el día en que empezó: a medianoche, el de un minuto acabaría siendo de ayer.
  const { task, url, workspaceId } = await setUpBoard(page, "elena@foco.test", "ELE", noonZone());
  // La otra pestaña es la de un equipo con el reloj una hora adelantado.
  const other = await context.newPage();
  await other.addInitScript(() => {
    const real = Date.now.bind(Date);
    const page = globalThis as typeof globalThis & { focoSkew?: number };
    Date.now = () => real() + (page.focoSkew ?? 3_600_000);
  });
  await page.goto(url);
  await other.goto("/foco");
  const card = page.getByRole("article").filter({ hasText: task.key });
  const widget = page.getByRole("region", { name: "Sesión en curso" });
  const start = other.getByRole("button", { name: "Iniciar foco" });

  await test.step("una tarea que no existe se dice y no inicia nada", async () => {
    await other.getByLabel("Tarea (opcional)").fill("ELE-999");
    await start.click();
    await expect(other.getByText("No existe esa tarea o no puedes verla.")).toBeVisible();
    await other.getByLabel("Minutos").fill("0");
    await start.click();
    await expect(other.getByText("Escribe un número de 1 a 180.")).toBeVisible();
    await check(other, "/foco sin sesión");
  });

  await test.step("al iniciarla aparece en el tablero, con el tiempo del servidor", async () => {
    await other.getByLabel("Tarea (opcional)").fill(task.key);
    await other.getByLabel("Minutos").fill("50");
    await start.click();
    await expect(counter(other)).toHaveText(/^(50:00|49:5\d)$/);
    await expect(card.getByText("En foco")).toBeVisible();
    await expect(widget).toContainText(task.key);
    await other.waitForTimeout(3_000);
    expect(await drift(other)).toBeLessThan(1.5);
    // La hora del equipo cambia a media sesión: el contador no se entera.
    await other.evaluate(() => Object.assign(globalThis, { focoSkew: -3_600_000 }));
    await other.waitForTimeout(1_500);
    expect(await drift(other)).toBeLessThan(1.5);
    await check(other, "/foco en marcha");
    await check(page, "tablero con foco");
  });

  await test.step("pausar en una y reanudar en la otra", async () => {
    await widget.getByRole("button", { name: "Pausar" }).click();
    await expect(other.getByRole("button", { name: "Reanudar" })).toBeVisible();
    await expect(card.getByText("En pausa")).toBeVisible();
    const paused = await counter(other).textContent();
    await other.waitForTimeout(2_000);
    expect(await counter(other).textContent()).toBe(paused);
    await other.getByRole("button", { name: "Reanudar" }).click();
    await expect(widget.getByRole("button", { name: "Pausar" })).toBeVisible();
    expect(await drift(other)).toBeLessThan(1.5);
  });

  await test.step("si otro cambia el título de la tarea, /foco lo sigue", async () => {
    await mutate(page, "tasks.update", { taskId: task.taskId, changes: { title: "Otro título" } });
    await expect(other.getByRole("link", { name: `${task.key} Otro título` })).toBeVisible();
  });

  await test.step("detener propone el descanso; saltarlo vuelve al principio", async () => {
    await other.getByRole("button", { name: "Detener" }).click();
    await expect(other.getByRole("heading", { name: "Toca descansar" })).toBeVisible();
    await expect(card.getByText("En foco")).toHaveCount(0);
    await check(other, "/foco con la propuesta de descanso");
    await other.getByRole("button", { name: "Iniciar descanso" }).click();
    await expect(counter(other)).toHaveText(/^(05:00|04:5\d)$/);
    await expect(widget).toContainText("Descanso");
    await other.getByRole("button", { name: "Saltar" }).click();
    await expect(start).toBeVisible();
    await expect(widget).toHaveCount(0);
  });

  await test.step("descartar no cuenta como foco", async () => {
    await start.click();
    await other.getByRole("button", { name: "Descartar sesión" }).click();
    await expect(start).toBeVisible();
    await expect(other.getByText(/^Hoy: .* 1 foco$/)).toBeVisible();
  });

  await test.step("los ajustes valen desde la siguiente sesión", async () => {
    await page.goto("/ajustes/foco");
    await page.getByLabel("Minutos de foco").fill("0");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Escribe un número de 1 a 180.")).toBeVisible();
    await expect(page.getByLabel("Minutos de foco")).toBeFocused();
    await page.getByLabel("Minutos de foco").fill("1");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Ajustes guardados.")).toBeVisible();
    // Solo viaja lo que se cambió: otra pestaña pudo guardar lo demás.
    await page.getByLabel("Focos antes del descanso largo").fill("3");
    const sent = page.waitForRequest(/focus\.updateSettings/);
    await page.getByRole("button", { name: "Guardar" }).click();
    expect((await sent).postData()).toContain('{"longBreakEvery":3}');
    await expect(page.getByText("Ajustes guardados.")).toBeVisible();
    await check(page, "/ajustes/foco");
  });

  await test.step("desde la tarea; al llegar a cero se cierra sola y avisa una vez", async () => {
    await page.goto(`/t/${task.key}`);
    await other.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.getByRole("button", { name: "Iniciar foco" }).click();
    await expect(page.getByRole("link", { name: "Ver la sesión" })).toBeVisible();
    await expect(counter(other)).toHaveText(/^(01:00|00:5\d)$/);
    // Empezó en otra pestaña: aquí el foco del teclado no se mueve.
    await expect(other.getByRole("region", { name: "Sesión de foco" })).not.toBeFocused();
    // A la vez: el aviso dura unos segundos, y la otra pestaña puede enterarse más tarde.
    const timeout = 75_000;
    const toast = page.getByText("Has terminado el foco. Toca un descanso de 5 min.");
    await Promise.all([
      expect(other.getByRole("heading", { name: "Toca descansar" })).toBeVisible({ timeout }),
      expect(toast).toBeVisible({ timeout }),
    ]);
    await expect.poll(() => notices).toEqual(["Has terminado el foco."]);
    // Dos notas, y en una sola de las dos pestañas.
    await expect.poll(() => notes).toEqual([660, 880]);
    await expect(page.getByText("Tiempo dedicado: 1 min")).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(notices).toHaveLength(1);
    expect(notes).toHaveLength(2);
  });

  await test.step("«Foco de hoy» en Mis tareas y las estadísticas con su CSV", async () => {
    await page.goto("/me");
    const today = page.getByRole("region", { name: "Foco de hoy" });
    await expect(today.getByRole("link")).toContainText(task.key);
    await expect(today).toContainText("1 min");
    await check(page, "/me con foco de hoy");

    await page.goto("/foco/estadisticas");
    await expect(page.getByText(/^Total: 1 min · 2 focos$/)).toBeVisible();
    await expect(page.getByRole("img", { name: /^Tiempo de foco por día/ })).toBeVisible();
    await page.getByText("Ver los días en una tabla").click();
    await expect(page.getByRole("table").first().getByRole("row")).toHaveCount(8);
    await check(page, "/foco/estadisticas");

    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exportar CSV" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    const csv = await readFile(await download.path(), "utf8");
    expect(csv.startsWith("\uFEFFfecha,")).toBe(true);
    expect(csv.trim().split("\n")).toHaveLength(3);
    expect(csv).toContain(task.key);

    await page.getByLabel("Workspace", { exact: true }).selectOption(workspaceId);
    await page.getByLabel("Clave de la tarea").fill("ELE-999");
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page.getByText(/^No existe ese workspace o esa tarea/)).toBeVisible();
    await page.goBack();
    await expect(page.getByText(/^Total: 1 min · 2 focos$/)).toBeVisible();
    await expect(page.getByLabel("Clave de la tarea")).toHaveValue("");
    await page.goto("/foco/estadisticas?desde=2027-02-01&hasta=2027-01-01");
    await expect(page.getByText(/^Revisa las fechas/)).toBeVisible();
  });
});

// Criterio C6 (PRD §19.1). El reloj simulado de Playwright mueve el de la página; el del servidor es el
// de Postgres, y mover hacia atrás las marcas de la sesión es lo mismo que adelantarlo.
test("pomodoro.drift-under-1s: 25 minutos con pausas y la pestaña en segundo plano", async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const { notices, notes } = await heard(context);
  await setUpBoard(page, "aurelia@foco.test", "AUR");
  await mutate(page, "focus.updateSettings", { sound: false });
  await page.clock.install();
  // Mientras se adelanta el tiempo no llega ninguna respuesta: lo que se ve lo cuenta la página sola.
  let answers: Promise<void> = Promise.resolve();
  let delivering = 0;
  await page.route(/focus\.status/, async (route) => {
    let turn: Promise<void>;
    let response: APIResponse;
    // Si se cierra el paso mientras se lee, lo leído ya es de antes, y se vuelve a pedir.
    do {
      turn = answers;
      await turn;
      response = await route.fetch();
    } while (turn !== answers);
    delivering += 1;
    // La página pudo cancelarla mientras esperaba.
    await route.fulfill({ response }).catch(() => undefined);
    delivering -= 1;
  });
  await page.goto("/foco");
  await page.getByRole("button", { name: "Iniciar foco" }).click();
  await expect(counter(page)).toHaveText(/^(25:00|24:5\d)$/);

  const ahead = async () => (await page.evaluate(() => performance.now())) - performance.now();
  let moved = await ahead();
  /** Adelanta la página con `run` y el servidor lo mismo que se haya adelantado ella. */
  const pass = async (run: () => Promise<void>) => {
    await run();
    const now = await ahead();
    const shift = `interval '${Math.round((now - moved) * 1000)} microseconds'`;
    moved = now;
    sql(`DO $$ DECLARE open uuid; pause uuid; BEGIN
      UPDATE pomodoro_sessions SET started_at = started_at - ${shift}
        WHERE ended_at IS NULL
          AND user_id = (SELECT id FROM "user" WHERE email = 'aurelia@foco.test')
        RETURNING id INTO STRICT open;
      -- De la más antigua a la más nueva: no se solapan ni un momento.
      FOR pause IN SELECT id FROM pomodoro_pauses WHERE session_id = open ORDER BY paused_at LOOP
        UPDATE pomodoro_pauses SET paused_at = paused_at - ${shift},
          resumed_at = resumed_at - ${shift} WHERE id = pause;
      END LOOP;
    END $$;`);
  };
  const hidden = (value: boolean) =>
    page.evaluate(
      (state) => {
        for (const [name, seen] of [
          ["visibilityState", state],
          ["hidden", state === "hidden"],
        ] as const) {
          Object.defineProperty(document, name, { configurable: true, get: () => seen });
        }
        document.dispatchEvent(new Event("visibilitychange"));
      },
      value ? "hidden" : "visible",
    );
  /** Lo que le queda en el servidor, en ms, y cuándo lo dijo, en el reloj de este proceso. */
  const server = async () => {
    const asked = performance.now();
    const { session } = await query<Status>(page, "focus.status");
    const left = session!.plannedMinutes * 60_000 - session!.elapsedMs;
    return { left, at: (asked + performance.now()) / 2 };
  };
  /** Cuándo cambia el contador, a cualquier segundo o a `text`, en el reloj de este proceso. Ese instante
   * no está redondeado: al pasar a «0:42» quedan 42 segundos. */
  const change = async (text?: string) => {
    const seen = await counter(page).evaluate(
      (element, wanted) =>
        new Promise<{ at: number; text: string }>((resolve) => {
          const observer = new MutationObserver(() => {
            const now = element.textContent ?? "";
            if (wanted !== undefined && now !== wanted) return;
            observer.disconnect();
            resolve({ at: performance.now(), text: now });
          });
          observer.observe(element, { characterData: true, childList: true, subtree: true });
        }),
      text,
    );
    return { at: seen.at - moved, left: seconds(seen.text) * 1000 };
  };
  /** Cuánto se aparta el contador del servidor, en ms. */
  const deviation = async () => {
    const shown = await change();
    const { left, at } = await server();
    return Math.abs(shown.left - (left + at - shown.at));
  };
  /** Pasa el tiempo sin que llegue ninguna respuesta; `check` mira antes de que lleguen. */
  const stretch = async (run: () => Promise<void>, check: () => Promise<void>) => {
    let release!: () => void;
    answers = new Promise((resolve) => (release = resolve));
    // La que ya iba de camino llega antes de mover el tiempo.
    await expect.poll(() => delivering).toBe(0);
    await page.waitForTimeout(200);
    await pass(run);
    await check();
    release();
    await page.waitForTimeout(500);
  };
  const work = async (left: RegExp, run: () => Promise<void>) => {
    await stretch(run, async () => {
      await expect(counter(page)).toHaveText(left);
      expect(await deviation()).toBeLessThan(1_000);
    });
    expect(await deviation()).toBeLessThan(1_000);
  };
  const pause = async (run: () => Promise<void>) => {
    await page.getByRole("button", { name: "Pausar" }).click();
    await expect(page.getByRole("button", { name: "Reanudar" })).toBeVisible();
    const paused = (await counter(page).textContent())!;
    const still = () => expect(counter(page)).toHaveText(paused);
    await stretch(run, still);
    await still();
    await page.getByRole("button", { name: "Reanudar" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();
    expect(await deviation()).toBeLessThan(1_000);
  };

  await test.step("7 minutos a la vista y 3 de pausa", async () => {
    await work(/^(18:00|17:[45]\d)$/, () => page.clock.runFor("07:00"));
    await pause(() => page.clock.runFor("03:00"));
  });
  await test.step("9 minutos en segundo plano, a un repaso por minuto, y 45 de pausa", async () => {
    await hidden(true);
    await work(/^(09:00|08:[2-5]\d)$/, async () => {
      for (let minute = 0; minute < 9; minute++) await page.clock.fastForward("01:00");
    });
    await hidden(false);
    await pause(() => page.clock.fastForward("45:00"));
  });
  await test.step("8 minutos con el equipo suspendido y 20 segundos de pausa", async () => {
    await work(/^(01:00|00:[1-5]\d)$/, () => page.clock.fastForward("08:00"));
    await pause(() => page.clock.fastForward("00:20"));
  });
  await test.step("a los 25 minutos llega a cero cuando el servidor", async () => {
    // El último tramo, sin respuestas: quedan 5 segundos, que pasan de verdad.
    const { left } = await server();
    await stretch(
      () => page.clock.fastForward(Math.round(left) - 5_000),
      async () => {
        const [zero, deadline] = await Promise.all([
          change("00:00"),
          server().then((now) => now.at + now.left),
        ]);
        expect(Math.abs(zero.at - deadline)).toBeLessThan(1_000);
      },
    );
  });
  await test.step("se cierra y avisa, sin sonar: el sonido está apagado", async () => {
    await expect(page.getByRole("heading", { name: "Toca descansar" })).toBeVisible({
      timeout: 45_000,
    });
    await expect.poll(() => notices).toEqual(["Has terminado el foco."]);
    // El aviso y el sonido van por separado: una nota puede tardar en oírse.
    await page.waitForTimeout(2_000);
    expect(notes).toEqual([]);
  });
});

test("una cuenta sin workspace también tiene su foco", async ({ page }) => {
  await signUp(page, "flora@foco.test");
  await page.goto(await linkFromMailbox(page, "flora@foco.test", "/verificar?token="));
  await page.getByRole("button", { name: "Confirmar mi email" }).click();
  await page.waitForURL("**/w/nuevo");
  await page.setViewportSize({ width: 375, height: 740 });
  let down = true;
  await page.route(/focus\.status/, (route) => (down ? route.abort() : route.continue()));
  await page.goto("/foco");
  await expect(page.getByText("No se ha podido cargar tu sesión de foco.")).toBeVisible();
  await check(page, "/foco sin poder cargar");
  down = false;
  await page.getByRole("button", { name: "Reintentar" }).click();
  await page.getByRole("button", { name: "Iniciar foco" }).click();
  await expect(counter(page)).toHaveText(/^(25:00|24:5\d)$/);
  await check(page, "/foco en móvil sin workspace");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(counter(page)).toBeVisible();
  await page.getByRole("button", { name: "Detener" }).click();
  await page.getByRole("button", { name: "Ahora no" }).click();
  await expect(page.getByRole("button", { name: "Iniciar foco" })).toBeVisible();
  await page.goto("/foco/estadisticas");
  await expect(page.getByText(/^Total: menos de 1 min · 1 foco$/)).toBeVisible();
  await page.goto("/ajustes/foco");
  await expect(page.getByLabel("Minutos de foco")).toHaveValue("25");
});
