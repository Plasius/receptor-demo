-- Partner logins: encrypted copy of the password for operator lookup (Partnerek page).
ALTER TABLE "User" ADD COLUMN "passwordEncrypted" TEXT;
