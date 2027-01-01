## 2. Color

| Token | Uso | Claro | Oscuro |
|---|---|---|---|
| `--color-background` | Fondo de la app | `#F0FDFA` | `#0F1F1E` |
| `--color-foreground` | Texto principal | `#134E4A` | `#E6FFFA` |
| `--color-card` | Tarjetas, paneles, barras | `#FFFFFF` | `#162A28` |
| `--color-muted` | Columnas del tablero, chips neutros | `#E8F1F4` | `#1E3634` |
| `--color-muted-foreground` | Texto secundario, claves de tarea | `#475569` | `#A3C4BF` |
| `--color-border` | Bordes decorativos (tarjetas, divisores) | `#D5EEEA` | `#2A4845` |
| `--color-input` | Bordes de controles (inputs, selects) | `#0D9488` | `#5B8C86` |
| `--color-ring` | Anillo de foco del teclado | `#0D9488` | `#2DD4BF` |
| `--color-primary` | Botón primario, selección, iconos activos | `#0F766E` | `#2DD4BF` |
| `--color-primary-hover` | Botón primario al pasar el puntero | `#115E59` | `#5EEAD4` |
| `--color-on-primary` | Texto sobre primario | `#FFFFFF` | `#042F2E` |
| `--color-link` | Texto teal: enlaces, marca | `#0F766E` | `#5EEAD4` |
| `--color-brand-soft` | Fondos teal suaves (navegación activa, chip de workspace) | `#CCFBF1` | `#134E4A` |
| `--color-on-brand-soft` | Texto sobre `brand-soft` | `#0F766E` | `#CCFBF1` |
| `--color-focus` | Solo foco: botón "Iniciar foco", anillo del contador | `#EA580C` | `#FB923C` |
| `--color-on-focus` | Texto sobre `focus` | `#1C0A00` | `#1C0A00` |
| `--color-focus-text` | Texto naranja de foco sobre tarjeta o fondo | `#C2410C` | `#FDBA74` |
| `--color-focus-soft` | Chip "En foco", fondo del anillo | `#FFEDD5` | `#431407` |
| `--color-on-focus-soft` | Texto sobre `focus-soft` | `#9A3412` | `#FDBA74` |
| `--color-destructive` | Botón de acción destructiva | `#DC2626` | `#F87171` |
| `--color-on-destructive` | Texto sobre `destructive` | `#FFFFFF` | `#1C0A00` |
| `--color-destructive-text` | Texto de error, "Cancelar invitación" | `#B91C1C` | `#FCA5A5` |
| `--color-destructive-soft` / `--color-on-destructive-soft` | Chip "Vencida" | `#FEE2E2` / `#B91C1C` | `#450A0A` / `#FCA5A5` |
| `--color-success-text` | Texto de éxito, columna `done` | `#166534` | `#4ADE80` |
| `--color-success-soft` / `--color-on-success-soft` | Chip de éxito | `#DCFCE7` / `#166534` | `#052E16` / `#86EFAC` |
| `--color-warning-text` | Texto de aviso | `#854D0E` | `#FACC15` |
| `--color-overlay` | Capa detrás de diálogos y hojas | `#000000` al 50 % | `#000000` al 60 % |
| `--color-warning-soft` / `--color-on-warning-soft` | Chip "Hoy" | `#FEF3C7` / `#854D0E` | `#422006` / `#FDE68A` |

### Contraste verificado

| Par (texto o control sobre fondo) | Umbral | Claro | Oscuro |
|---|---|---|---|
| foreground / background · card · muted | 4,5 | 9,09 · 9,48 · 8,27 | 16,23 · 14,36 · 12,28 |
| muted-foreground / background · card · muted | 4,5 | 7,27 · 7,58 · 6,61 | 9,07 · 8,03 · 6,86 |
| on-primary / primary · primary-hover | 4,5 | 5,47 · 7,58 | 7,77 · 9,78 |
| link / background · card · muted | 4,5 | 5,25 · 5,47 · 4,77 | 11,49 · 10,17 · 8,70 |
| on-brand-soft / brand-soft | 4,5 | 4,86 | 8,41 |
| on-focus / focus | 4,5 | 5,40 | 8,49 |
| focus-text / card · background · muted | 4,5 | 5,18 · 4,97 · 4,52 | 8,92 · 10,08 · 7,63 |
| on-focus-soft / focus-soft | 4,5 | 6,38 | 9,28 |
| on-destructive / destructive | 4,5 | 4,83 | 6,95 |
| destructive-text / card · background · muted | 4,5 | 6,47 · 6,20 · 5,64 | 7,93 · 8,96 · 6,78 |
| on-destructive-soft / destructive-soft | 4,5 | 5,30 | 8,51 |
| success-text / card · background · muted | 4,5 | 7,13 · 6,84 · 6,22 | 8,63 · 9,76 · 7,38 |
| on-success-soft / success-soft | 4,5 | 6,49 | 10,62 |
| warning-text / card · background · muted | 4,5 | 6,85 · 6,57 · 5,98 | 9,82 · 11,10 · 8,40 |
| on-warning-soft / warning-soft | 4,5 | 6,15 | 11,70 |
| input / card · background | 3 | 3,74 · 3,59 | 3,97 · 4,49 |
| ring / background · card | 3 | 3,59 · 3,74 | 9,13 · 8,08 |
| primary / card · background · muted (iconos activos) | 3 | 5,47 · 5,25 · 4,77 | 8,08 · 9,13 · 6,91 |

### Roles semánticos

