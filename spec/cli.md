## 10. CLI y MCP

```
foco auth login [--url <dirección>] | logout | whoami                F2
foco workspace list | use <clave>                                    F2
foco project list | create <nombre>                                  F2
foco folder list [--project <proyecto>] | create <nombre> --project <proyecto>   F2
foco board list [--project <proyecto>] | show <tablero> | watch <tablero> | create <nombre> --project <proyecto> [--folder <carpeta>]   F2
foco task list [--mine] [--due today|week|overdue] [--column <columna>] [--board <tablero>] [--project <proyecto>] | list --trashed   F2
foco task show <clave>                                               F2
foco task create --title <título> [--parent <clave> | --board <tablero>] [--column <columna>] [--description <texto>] [--priority <prioridad>] [--start <fecha>] [--due <fecha>[T<hora>]] [--estimate <minutos>] [--assign @h] [--tag <tag>]   F2
foco task update <clave> [--title <título>] [--description <texto>] [--priority <prioridad>] [--start <fecha>] [--due <fecha>[T<hora>]] [--estimate <minutos>]   F2
foco task move <clave> --to <columna>                                F2
foco task transfer <clave> --board <tablero> [--column <columna>]    F2
foco task assign <clave> @handle | unassign <clave> @handle | done <clave>   F2
foco task tag <clave> [--add <tag>] [--remove <tag>]                 F2
foco task trash <clave> | restore <clave>                            F2
foco checklist add <clave> <título> | rename <clave> <checklist> <título> | delete <clave> <checklist> [--yes]   F2
foco checklist item add <clave> <checklist> <texto> | item toggle <clave> <ítem> | item rename <clave> <ítem> <texto> | item delete <clave> <ítem>   F2
foco pomodoro start [--task <clave>] [--minutes N] [--break] [--wait]   F2
foco pomodoro pause | resume | stop [--discard] | status [--watch]   F2
foco pomodoro stats [--day|--week] [--workspace <clave>] [--task <clave>] [--from <fecha>] [--to <fecha>] [--csv]   F2
foco pomodoro settings [--focus N] [--short N] [--long N] [--every N] [--auto-break on|off] [--auto-focus on|off] [--sound on|off]   F2
foco task show <clave> --activity                                    F3
foco comment list <clave> | add <clave> <texto>                      F3
foco search <consulta>                                               F4
foco notification list [--before <id>] | read <id>                     F4
foco task field <clave> <campo>=<valor>                              F4
foco task link <clave> --type <relación> --to <clave> | unlink <clave> --to <clave>   F4
foco mcp                                                             F2
```

**Tools MCP.**

| Tool | Scope | Fase |
|---|---|---|
| `list_workspaces`, `list_projects`, `list_folders`, `list_boards`, `get_board`, `list_tasks`, `get_task` | `read` | F2 |
| `create_task` (con `parent` opcional), `update_task`, `move_task`, `transfer_task`, `trash_task`, `restore_task`, `set_assignees`, `set_tags`, `add_checklist`, `rename_checklist`, `delete_checklist`, `add_checklist_item`, `toggle_checklist_item`, `rename_checklist_item`, `delete_checklist_item`, `create_folder`, `create_board` | `write` | F2 |
| `pomodoro_start` (con `task`, exige además `read`), `pomodoro_pause`, `pomodoro_resume`, `pomodoro_stop` (con `discard` opcional), `pomodoro_status`, `pomodoro_stats`, `pomodoro_settings_get`, `pomodoro_settings_update` | `pomodoro` | F2 |
| `list_comments` | `read` | F3 |
| `add_comment` | `write` | F3 |
| `search`, `list_notifications` | `read` | F4 |
| `mark_notification_read`, `set_custom_field` | `write` | F4 |
| `add_dependency` (con `type`), `remove_dependency` | `read` y `write` | F4 |
| `list_activity` | `read` | F6 |

Total: 32 tools en F2, 34 en F3, 40 en F4 y 41 en F6.

