# Foco

Gestor de proyectos y tareas con **Kanban en tiempo real**, **Pomodoro ligado a tareas** y un **CLI y servidor MCP** para operar el tablero desde la terminal o desde un asistente de IA, con claves de tarea dictables como `FOC-42`.

![Un tablero en la terminal que cambia mientras otra terminal y Claude Code crean y mueven tareas](assets/demo.svg)

_Grabado contra una instancia de prueba, con las esperas recortadas._

## Qué hace

- **Tareas en tiempo real:** tablero, lista, calendario y gantt (en el móvil, estos dos como listas por fecha), con subtareas, dependencias, campos personalizados, tareas que se repiten y automatizaciones.
- **Foco:** sesiones Pomodoro ligadas a una tarea, las mismas en todas las pestañas y en la terminal, con estadísticas.
- **Desde la terminal o un asistente:** el CLI `foco` y su servidor MCP, con tokens de alcance limitado.
- **En equipo:** workspaces con roles, invitados que solo ven lo que se les comparte, comentarios con adjuntos, notificaciones, búsqueda y bitácora.

> **Estado: en desarrollo.** Todo lo de arriba ya funciona. Falta el primer despliegue en producción y la primera release con los binarios del CLI.

## Probarlo en local

Solo hace falta Docker Engine 28 o superior con Compose, en modo normal, y que el clon sea de un usuario con uid 1000, el habitual en Linux y WSL: el contenedor trabaja con ese uid sobre la carpeta del repo. Bun, Node y Postgres corren en contenedores.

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

Abre `http://localhost:3000` y entra con la cuenta de ejemplo, `demo@foco.localhost` y `foco-demo-tablero-azul`. En local los emails no se envían: quedan en `http://localhost:3000/dev/buzon`.

## Licencia

[MIT](LICENSE).
