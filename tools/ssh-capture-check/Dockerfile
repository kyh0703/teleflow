FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        libcap2-bin openssh-server procps python3 tshark \
    && rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_* \
    && useradd --create-home --shell /bin/sh --password '*' capture \
    && chgrp capture /usr/bin/dumpcap \
    && chmod 0750 /usr/bin/dumpcap \
    && setcap cap_net_raw=ep /usr/bin/dumpcap
