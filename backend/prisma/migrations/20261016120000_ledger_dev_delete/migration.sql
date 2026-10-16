-- 발자국 원장 append-only 트리거: UPDATE는 항상 거부.
-- DELETE는 개발 정리 스크립트(npm run dev:reset-stamps)가 같은 트랜잭션 안에서
-- set_config('logtrip.allow_ledger_delete', 'on', true)(= SET LOCAL)로 켰을 때만 허용.
-- 트랜잭션이 끝나면 설정이 자동으로 사라지므로 다른 세션·다음 트랜잭션은 계속 거부됨.
CREATE OR REPLACE FUNCTION footprint_ledger_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('logtrip.allow_ledger_delete', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'footprint_ledger is append-only (% not allowed)', TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
