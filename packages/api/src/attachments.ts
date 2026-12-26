// Subida y descarga de adjuntos por HTTP (TRD §2.4 y §12): lo único del dominio fuera de tRPC, porque
// es un archivo por partes. Los permisos, límites y tipos los decide `core`. Solo con sesión web: un
// token no adjunta ni descarga.
import {
  type createLogger,
  type Db,
  errorDiagnostics,
  getAttachment,
  INLINE_IMAGE_TYPES,
  Invalid,
  RateLimited,
  type SessionLimiter,
  type Storage,
  uploadAttachment,
} from "@foco/core";
import { TRPCError } from "@trpc/server";
import { PublicError, publicErrorShape, toPublicError } from "./errors";
import { crossOriginWithCookie, NO_STORE } from "./handler";
import type { SessionReader } from "./services";

/** Con el nombre del archivo, codificado con `encodeURIComponent`: en la dirección quedaría en los
 * registros del proxy. */
export const FILE_NAME_HEADER = "x-foco-file-name";
/** Subidas a la vez por cuenta: lo que se está recibiendo aún no cuenta en la cuota. */
export const MAX_PARALLEL_UPLOADS = 3;

/** Abierto en una pestaña no ejecuta ni carga nada. Los estilos son los del visor de imágenes del
 * navegador. `next.config.ts` deja fuera esta ruta: la política de la API sustituiría a esta. */
const DOWNLOAD_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

export interface AttachmentOptions {
  db: Db;
  appUrl: string;
  readSession: SessionReader;
  /** El de la API: subir o descargar gasta un punto del mismo cupo. */
  limiter: SessionLimiter;
  log: ReturnType<typeof createLogger>;
  storage: Storage;
  quotaBytes: number;
}

/** El cuerpo, por partes. No lo cancela al dejarlo a medias: en Node eso corta la conexión antes de
 * que salga la respuesta que dice por qué. */
async function* chunksOf(body: ReadableStream<Uint8Array> | null) {
  if (body === null) return;
  const reader = body.getReader();
  try {
    for (;;) {
      let next;
      try {
        next = await reader.read();
      } catch (error) {
        // Quien subía se fue: no es un fallo del servidor.
        throw new Invalid("attachment_interrupted", ["file"], String(error));
      }
      if (next.done) return;
      yield next.value;
    }
  } finally {
    reader.releaseLock();
  }
}

function fileNameOf(headers: Headers): string {
  try {
    return decodeURIComponent(headers.get(FILE_NAME_HEADER) ?? "");
  } catch {
    return "";
  }
}

function declaredBytesOf(headers: Headers): number | null {
  const value = headers.get("content-length");
  return value !== null && /^\d{1,15}$/.test(value) ? Number(value) : null;
}

/** `Content-Disposition` (RFC 6266): el nombre exacto va en `filename*`, codificado; `filename`, para
 * quien no lo entienda, sin nada que cierre las comillas. */
export function disposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function createAttachmentHandlers(options: AttachmentOptions) {
  const { db, storage, quotaBytes, log } = options;
  const uploading = new Map<string, number>();

  async function actorOf(request: Request, responseHeaders: Headers) {
    if (request.headers.has("authorization")) {
      throw new PublicError("FORBIDDEN", { reason: "session_only" }, undefined);
    }
    if (crossOriginWithCookie(request, options.appUrl)) {
      throw new PublicError("FORBIDDEN", {}, undefined);
    }
    const session = await options.readSession(request.headers, false, responseHeaders);
    if (session === null) throw new TRPCError({ code: "UNAUTHORIZED" });
    await options.limiter.consume(session.sessionId);
    const { userId, activeWorkspaceId } = session;
    return { via: "session" as const, userId, activeWorkspaceId };
  }

  /** Los errores salen con la misma forma que los de tRPC. */
  function failure(error: unknown, requestId: string, headers: Headers): Response {
    const tooLarge = error instanceof Invalid && error.reason === "attachment_too_large";
    const publicError = tooLarge
      ? new PublicError("PAYLOAD_TOO_LARGE", { reason: error.reason }, error)
      : toPublicError(error);
    const shape = publicErrorShape(publicError, requestId);
    const status = shape.data.httpStatus;
    const errors = errorDiagnostics(error, { messages: status >= 500 });
    if (status >= 500) log.error({ requestId, errors }, "error interno en un adjunto");
    else log.debug({ requestId, errors, code: publicError.code }, "adjunto rechazado");
    return Response.json({ error: shape }, { status, headers });
  }

  const handle =
    (run: (request: Request, headers: Headers, id: string) => Promise<Response>) =>
    async (request: Request, id = ""): Promise<Response> => {
      const headers = new Headers({ "cache-control": NO_STORE });
      try {
        return await run(request, headers, id);
      } catch (error) {
        const response = failure(error, crypto.randomUUID(), headers);
        // Puede quedar cuerpo sin leer: esta conexión no sirve para otra petición.
        if (request.method === "POST") response.headers.set("connection", "close");
        return response;
      }
    };

  return {
    /** `POST /api/attachments?task=<clave o id>` con el archivo como cuerpo. */
    upload: handle(async (request, headers) => {
      const actor = await actorOf(request, headers);
      const running = uploading.get(actor.userId) ?? 0;
      if (running >= MAX_PARALLEL_UPLOADS) throw new RateLimited(5);
      uploading.set(actor.userId, running + 1);
      try {
        const upload = await uploadAttachment(
          { db, storage, quotaBytes },
          {
            actor,
            taskId: new URL(request.url).searchParams.get("task") ?? "",
            name: fileNameOf(request.headers),
            declaredBytes: declaredBytesOf(request.headers),
            body: chunksOf(request.body),
          },
        );
        return Response.json(upload, { status: 201, headers });
      } finally {
        const left = uploading.get(actor.userId)! - 1;
        if (left > 0) uploading.set(actor.userId, left);
        else uploading.delete(actor.userId);
      }
    }),

    /** `GET /api/attachments/<id>`. Solo un mapa de bits se ve en línea; todo lo demás se
     * descarga sin decir de qué tipo es (attachments.svg-and-html-never-inline). */
    download: handle(async (request, headers, id) => {
      headers.set("content-security-policy", DOWNLOAD_POLICY);
      const actor = await actorOf(request, headers);
      const { storageKey, name, contentType } = await getAttachment(db, {
        actor,
        attachmentId: id,
      });
      const file = await storage.getStream(storageKey);
      if (file === null) throw new Error(`falta el archivo del adjunto ${id}`);
      const inline = INLINE_IMAGE_TYPES.has(contentType);
      headers.set("content-type", inline ? contentType : "application/octet-stream");
      headers.set("content-length", String(file.size));
      headers.set("content-disposition", disposition(inline ? "inline" : "attachment", name));
      headers.set("x-content-type-options", "nosniff");
      headers.set("cross-origin-resource-policy", "same-origin");
      return new Response(file.stream, { headers });
    }),
  };
}
