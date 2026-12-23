#!/bin/bash
# Throwaway certificates and keys. None of these protect anything. Needs openssl, ssh-keygen, keytool and gpg.
D=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); cd "$T" || exit 1
q() { "$@" >/dev/null 2>&1 || echo "failed: $*"; }
q openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3650 -subj "/C=GB/O=Harbour Test/CN=Harbour Test Root" -addext "basicConstraints=critical,CA:TRUE"
q openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout ec.key -out leaf.csr -subj "/C=GB/L=Leith/O=Harbour Test/CN=harbour.test" -addext "subjectAltName=DNS:harbour.test,DNS:*.harbour.test,IP:10.0.0.5,IP:2001:db8::1"
printf 'subjectAltName=DNS:harbour.test,DNS:*.harbour.test,IP:10.0.0.5,IP:2001:db8::1\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth,clientAuth\nbasicConstraints=CA:FALSE\nauthorityInfoAccess=OCSP;URI:http://ocsp.harbour.test\ncrlDistributionPoints=URI:http://crl.harbour.test/a.crl\ncertificatePolicies=2.23.140.1.2.1\n' > ext
q openssl x509 -req -in leaf.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 300 -extfile ext -out leaf.crt
q openssl x509 -req -in leaf.csr -CA ca.crt -CAkey ca.key -not_before 20200101000000Z -not_after 20210101000000Z -out expired.crt
cat leaf.crt ca.crt > "$D/chain.pem"; cp expired.crt leaf.csr "$D/"; openssl x509 -in leaf.crt -outform DER -out "$D/leaf.der"
cp ec.key "$D/open.key"; q openssl pkcs8 -topk8 -in ca.key -out "$D/locked.key" -passout pass:test -v2 aes-256-cbc
q openssl pkcs12 -export -in leaf.crt -inkey ec.key -certfile ca.crt -out "$D/bundle.p12" -passout pass:test -name harbour
q openssl crl2pkcs7 -nocrl -certfile "$D/chain.pem" -out "$D/chain.p7b"
printf '[ca]\ndefault_ca=d\n[d]\ndatabase=i\ncrlnumber=n\ndefault_md=sha256\ndefault_crl_days=30\n' > cnf; : > i; echo 05 > n
q openssl ca -config cnf -revoke leaf.crt -keyfile ca.key -cert ca.crt -crl_reason keyCompromise; q openssl ca -config cnf -gencrl -keyfile ca.key -cert ca.crt -out "$D/revoked.crl"
q ssh-keygen -t ed25519 -N '' -C keeper@harbour.test -f id; cp id "$D/ssh.key"; cp id.pub "$D/ssh.pub"; q ssh-keygen -t rsa -b 2048 -N test -C locked -f idr; cp idr "$D/ssh-locked.key"
q ssh-keygen -s id -I keeper -n keeper,admin -V 20200101:20210101 idr.pub; cp idr-cert.pub "$D/ssh-cert.pub"
q keytool -genkeypair -alias harbour -keyalg RSA -keysize 2048 -storetype JKS -keystore "$T/s.jks" -storepass testtest -keypass testtest -dname "CN=Harbour Java"; cp s.jks "$D/store.jks"
export GNUPGHOME="$T/g"; mkdir -m 700 g; q gpg --batch --passphrase '' --quick-gen-key "Harbour Keeper <keeper@harbour.test>" ed25519 sign 1y
F=$(gpg --list-keys --with-colons 2>/dev/null | awk -F: '/^fpr/{print $10; exit}'); q gpg --batch --passphrase '' --quick-add-key "$F" cv25519 encr 1y
gpg --armor --export > "$D/keeper.asc" 2>/dev/null; echo "The tide is in." > tide.txt; q gpg --batch --yes -o "$D/tide.gpg" --sign tide.txt; q gpg --batch --yes -o "$D/tide.sig" --detach-sign tide.txt; q gpg --batch --yes -o "$D/tide.txt.asc" --clearsign tide.txt; q gpg --batch --yes --trust-model always -r keeper -o "$D/locked.gpg" --encrypt tide.txt
echo "gpg fingerprint $F"; ssh-keygen -lf id.pub; openssl x509 -in leaf.crt -noout -fingerprint -sha256; gpgconf --kill all; rm -rf "$T"
