-- Release 1.1.0: ricerca delle opere per codice, con una funzione PL/pgSQL.
-- Demo S2 (Tabella F-1 del manuale): la funzione costruisce la query concatenando il codice
-- ricevuto. Il JavaScript la chiama con un parametro, quindi i SAST sul codice dell'app non
-- vedono nulla; la SQL injection e' qui, nel database.
CREATE FUNCTION cerca_opere(p_codice text)
RETURNS SETOF bigint
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY EXECUTE
    'SELECT id FROM opere WHERE codice_opera = ''' || p_codice || ''' ORDER BY codice_opera';
END;
$$;
