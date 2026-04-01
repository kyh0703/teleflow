FROM ubuntu:24.04

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        asterisk \
        asterisk-core-sounds-en \
    && rm -rf /var/lib/apt/lists/*

COPY asterisk/ /etc/asterisk/

EXPOSE 5060/udp
EXPOSE 10000-10099/udp

CMD ["asterisk", "-f", "-U", "root", "-G", "root", "-vv"]
