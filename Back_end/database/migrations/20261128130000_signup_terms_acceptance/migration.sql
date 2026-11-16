-- Feature-033.C3: aceite dos Termos de Uso e da Política de Privacidade no cadastro.
CREATE TABLE "SignupTermsAcceptance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "privacyVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipTruncated" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "SignupTermsAcceptance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SignupTermsAcceptance_userId_idx" ON "SignupTermsAcceptance"("userId");

ALTER TABLE "SignupTermsAcceptance" ADD CONSTRAINT "SignupTermsAcceptance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
