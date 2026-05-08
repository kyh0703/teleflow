FROM ubuntu:24.04

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        asterisk \
        asterisk-core-sounds-en \
    && rm -rf /var/lib/apt/lists/*

COPY . /opt/teleflow-local-sip-server/

RUN /opt/teleflow-local-sip-server/scripts/generate-pool-config.sh --from-csv \
    && cp -r /opt/teleflow-local-sip-server/asterisk/* /etc/asterisk/

EXPOSE 5060/udp
EXPOSE 10000-10099/udp

CMD ["asterisk", "-f", "-U", "root", "-G", "root", "-vv"]
