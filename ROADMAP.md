# Roadmap

Estado: repos → proyectos → épicas → tareas, kanban, git/verificación, UI con animaciones, dock de terminales persistentes (tmux aislado), skills (incluidas las `aw-*`), documentos de épica (con «crear épica desde documento»), modos de sesión, «Aplicar skill» y una primera pasada de seguridad y la base de conocimiento RAG (Qdrant + fastembed, `aw search`, vista «Conocimiento») **hecho**.

## En curso

Nada activo. Siguiente candidato: validar con un agente real (ver TODO).

## TODO (pendiente, sin orden estricto)

### Validación
- Probar de punta a punta con una tarea real: Planificador → tareas → Ejecutor → Revisor, los denies de Copilot por modo, el entorno filtrado, las skills `aw-*` y las sesiones tmux.

### Seguridad
- Revisar el contenedor: si corre como root y si el monorepo puede montarse de solo lectura salvo para git.
- Decidir quién puede fijar `verify_command` (se ejecuta con shell).
- Confirmación en operaciones destructivas desde la UI.
- Hecho en la primera pasada: API solo en `127.0.0.1` con guardas de `Host`/`Origin`; bridge con `Host` local y `Origin` obligatorio; denies del ejecutor (`git push/reset --hard/clean/checkout/switch`, `git branch -D`, `rm -rf`, `sudo`); `curl`/`wget`/`nc` denegados en todos los modos; entorno del agente sin variables que parezcan secretos (salvo credenciales de Copilot/Claude).

### Pulido
- Mostrar proyectos archivados en la UI (la API ya lo soporta).
- Mejor descubrimiento de carpetas de monorepo.
- LaunchAgent para arrancar el bridge solo.
