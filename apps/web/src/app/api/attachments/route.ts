// Subida de adjuntos (TRD §12): el archivo es el cuerpo de la petición, tal cual.
import { server } from "../../../server/services";

export const POST = (request: Request) => server().attachments.upload(request);
