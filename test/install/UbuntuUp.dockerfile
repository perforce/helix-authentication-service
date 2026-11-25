FROM ubuntu:24.04
#
# Test the install when an older Node.js package is already installed.
#
# $ docker build -f test/install/UbuntuUp.dockerfile -t has-ubuntuup-install .
# $ docker image ls | grep has-ubuntuup-install
#

# The docker base images are generally minimal, and our package and its
# post-install script have certain requirements, so install those now.
COPY --chmod=0755 build/retry.sh /usr/local/bin/retry
RUN retry sh -c 'apt-get -q update && \
    apt-get -q -y install ca-certificates curl gnupg iputils-ping sudo systemd'

# install the previous LTS version of Node.js via package
RUN mkdir -p /etc/apt/keyrings
RUN retry curl -fsSL -o nodesource-repo.gpg.key https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key
RUN gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg nodesource-repo.gpg.key
RUN echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
RUN retry sh -c 'apt-get -q update && apt-get -q -y install nodejs'
RUN test -f /usr/bin/node
RUN node --version | grep -Eq '^v22\.'

# install (and configure) script(s) want to run as non-root user, and npm
# expects a home directory that the user has permissions to write to
RUN useradd -m charlie
RUN echo 'charlie ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/charlie
USER charlie
ENV USER=charlie
WORKDIR /home/charlie

# copy and extract the tarball from the previous build stage
COPY helix-authentication-service.tgz .
RUN tar zxf helix-authentication-service.tgz && \
    mv helix-authentication-service helix-auth-svc

# run the install script non-interactively
RUN ./helix-auth-svc/install.sh -n --no-ping --no-create-user --no-systemd --upgrade

# ensure latest version of node has been installed as expected
RUN node --version | grep -Eq '^v24\.'

# run the configure script and set up OIDC
RUN ./helix-auth-svc/bin/configure-auth-service.sh -n \
    --base-url https://localhost:3000 \
    --oidc-issuer-uri https://oidc.issuer \
    --oidc-client-id client_id \
    --oidc-client-secret client_secret

# ensure configure script created the OIDC client secret file
RUN test -f helix-auth-svc/client-secret.txt
RUN grep -q 'client_secret' helix-auth-svc/client-secret.txt
RUN test -f helix-auth-svc/.env
RUN cat helix-auth-svc/.env
RUN grep -q 'https://localhost:3000' helix-auth-svc/.env
RUN grep -q 'https://oidc.issuer' helix-auth-svc/.env
