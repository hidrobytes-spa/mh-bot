// Precarga de las pruebas: sin ruido de logs (un LOG_LEVEL definido por quien corre las pruebas tiene prioridad).
process.env.LOG_LEVEL ??= 'silent';
