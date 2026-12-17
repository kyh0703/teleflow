FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends kamailio=5.7.4-1build7 \
    && rm -rf /var/lib/apt/lists/*
COPY kamailio.cfg /etc/kamailio/teleflow-check.cfg
COPY run-container.sh /opt/teleflow/run-container.sh
ENTRYPOINT ["bash", "/opt/teleflow/run-container.sh"]
