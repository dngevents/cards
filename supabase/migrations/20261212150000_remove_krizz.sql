-- Giin 12.12.: Krizz kommt aus dem Set
delete from public.draws where card_id like 'krizz-%';
delete from public.collection where card_id like 'krizz-%';
delete from public.cards where person_id = 'krizz';
delete from public.persons where id = 'krizz';
