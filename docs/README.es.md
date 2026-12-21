# Boundary HTTP

Un laboratorio de sistemas en C++20 para entender cómo funciona un servidor HTTP en Linux: reactor `epoll`, sockets no bloqueantes, pool de workers, control de carga y acceso a archivos por descriptores.

## ¿Un byte cambia el resultado?

Un cliente deja de leer un archivo de 8 MiB. Con un límite compartido de 8.388.608 bytes, el servidor responde 503 a otro cliente que pide un byte. Al repetir la prueba con un límite de 8.388.609 bytes, responde 200. En ambos casos `HEAD` devuelve la longitud correcta y el servidor recupera el espacio cuando el primer cliente se desconecta.

`--max-buffered-bytes` permite reservar hasta 64 MiB por defecto entre los archivos que los trabajadores leen, las respuestas en cola y las que siguen enviándose. Es un límite de datos de archivos. Las cabeceras, el resto de la memoria del proceso y los búferes del sistema operativo quedan fuera de ese límite.

```sh
make
python3 -m unittest discover -s tests -p test_server.py -k budget -v
```

[Prueba y métricas](body-budget.md) · [Código C++](../include/boundary/budget.hpp)

## ¿Se repite una racha larga?

Las grabaciones se hicieron antes de incorporar el límite compartido.

[Compara seis nuevas parejas de grabaciones](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=3&us=10000#order). Selecciona la 3 y luego la 6. Con 24 clientes, hubo 402 y 406 solicitudes fuera del plazo de 10 ms. Aun así, la racha más larga pasó de 14 a 7 solicitudes. Puedes fijar también la cantidad de rachas y descargar los recuentos exactos. [Consulta el método y los datos](bursts.md).

## ¿Qué cambia si se reordenan los mismos retrasos?

[Explora las rachas](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?us=10000#order). Con 24 clientes, 453 de las 1.000 solicitudes superaron los 10 ms. La racha más larga empezó en la solicitud 157 y duró 15 solicitudes. Solo el 0,3340 % de las distribuciones posibles de esos 453 retrasos tiene una racha igual o mayor si todas las posiciones son equiprobables. Con cuatro clientes la racha máxima fue de una solicitud.

El cálculo usa el orden de envío al ejecutor. Las solicitudes concurrentes pueden finalizar en otro orden. Esta referencia describe las dos grabaciones y no identifica la causa. [Consulta el método](order.md) o reproduce el cálculo con Python desde la raíz del proyecto.

```sh
python3 tools/streaks.py --us 10000 docs/traces/c4.json docs/traces/c24.json
```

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
