# Foco

Gestor de proyectos y tareas con **Kanban en tiempo real**, **Pomodoro ligado a tareas** y un **CLI y servidor MCP** para operar el tablero desde la terminal o desde un asistente de IA, con claves de tarea dictables como `FOC-42`.

![Un tablero en la terminal que cambia mientras otra terminal y Claude Code crean y mueven tareas](docs/demo.svg)

_Grabado contra una instancia de prueba, con las esperas recortadas._

## Qué hace

- **Tareas en tiempo real:** tablero, lista, calendario y gantt (en el móvil, estos dos como listas por fecha), con subtareas, dependencias, campos personalizados, tareas que se repiten y automatizaciones.
- **Foco:** sesiones Pomodoro ligadas a una tarea, las mismas en todas las pestañas y en la terminal, con estadísticas.
- **Desde la terminal o un asistente:** el CLI `foco` y su servidor MCP, con tokens de alcance limitado.
- **En equipo:** workspaces con roles, invitados que solo ven lo que se les comparte, comentarios con adjuntos, notificaciones, búsqueda y bitácora.

> **Estado: en desarrollo.** Todo lo de arriba ya funciona (fases 0 a 4 del [plan](docs/plan/README.md)). Falta el primer despliegue en producción y la primera release con los binarios del CLI.

## Probarlo en local

Solo hace falta Docker Engine 28 o superior con Compose, en modo normal, y que el clon sea de un usuario con uid 1000, el habitual en Linux y WSL ([por qué](docs/guia-completa.md#desarrollo-local)). Bun, Node y Postgres corren en contenedores.

```bash
docker compose -f compose.dev.yml up -d --build
docker compose -f compose.dev.yml exec dev bash

# Dentro del contenedor
cp .env.example .env
bun install
bun run db:migrate
bun run db:seed
bun run dev
```

Abre `http://localhost:3000`. La cuenta de ejemplo, el buzón local y cómo recorrerlo, en [Desarrollo local](docs/guia-completa.md#desarrollo-local).

## Más

| Para | Lee |
|---|---|
| Instalar y usar `foco`, y conectar un asistente | [CLI y MCP](docs/guia-completa.md#cli-y-mcp) |
| Desplegarlo y mantenerlo | [Despliegue en Coolify](docs/guia-completa.md#despliegue-en-coolify) · [Variables de entorno](docs/guia-completa.md#variables-de-entorno) · [Copias de seguridad](docs/guia-completa.md#copias-de-seguridad) |
| Contribuir | [Comandos](docs/guia-completa.md#comandos) · [Estándares](docs/ESTANDARES.md) · [Plan](docs/plan/README.md) · [AGENTS.md](AGENTS.md) |
| Saber qué se construye y cómo | [PRD](docs/PRD.md) · [TRD](docs/TRD.md) · [los demás documentos](docs/guia-completa.md#documentos) |

## Licencia

[MIT](LICENSE).
