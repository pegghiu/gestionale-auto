-- 30/12/2026 (Gianluca): le schede -Y sono chiuse.
-- Noleggiatori (Arval, Ayvens, Alphabet): scheda aperta senza sigla, chiusa -Y, Ayvens fatturata -YF.
-- La sigla non e' piu' il prefisso della divisione ma un suffisso (tipo), come -V per le vendite:
-- cosi' vale da sola ogni regola delle schede chiuse (niente ore e ricambi, data di chiusura, domanda entro 3 giorni).
-- Gia' eseguito sul database il 30/12/2026.
update divisioni set prefisso = '', tipi_ammessi = array['','Y','YF'] where codice = 'AYVENS';
update divisioni set prefisso = '', tipi_ammessi = array['','Y'] where codice in ('ARVAL','ALPHABET');
-- unica scheda vera che aveva gia' -Y: 26/1165-Y (Ayvens), ora chiusa
update rapportini set tipo = 'Y' where numero = '26/1165-Y' and coalesce(tipo,'') = '' and stato <> 'prova';
