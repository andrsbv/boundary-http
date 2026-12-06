# Boundary HTTP

Un laboratorio de sistemas en C++20 para entender cómo funciona un servidor HTTP en Linux: reactor `epoll`, sockets no bloqueantes, pool de workers, control de carga y acceso a archivos por descriptores.

```bash
make
./build/boundary-http --root www --port 8080
```

Abre `http://127.0.0.1:8080/`. Consulta `/_health` y `/_metrics`; detén el proceso con Ctrl+C. Para verificarlo:

```bash
make test
make sanitize
make clean
make
python3 tools/benchmark.py --requests 1000 --concurrency 16
```

El benchmark inicia su propio servidor local y verifica el contenido de las respuestas. Las cifras dependen del cliente Python y del entorno; no son una promesa de capacidad en producción.

La versión inicial admite GET/HEAD, una respuesta por conexión y archivos de tamaño limitado. Rechaza rutas de escape, enlaces simbólicos, archivos especiales y cabeceras ambiguas. Tiene límites de conexiones, trabajo pendiente y tiempo por etapa.

Es un proyecto experimental para aprender y reproducir comportamientos: no incluye TLS, autenticación, keep-alive ni el protocolo HTTP completo. Lee el [modelo y sus límites](scope.md) y la [arquitectura](architecture.md). Las lecturas de archivos se ejecutan en workers y pueden bloquear; no se implementa I/O asíncrona de disco.
