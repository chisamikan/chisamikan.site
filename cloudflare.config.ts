import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'chisamikan-site',
    compatibilityDate: '2026-07-15',
    compatibilityFlags: ['nodejs_compat'],
    // Astroの処理に加えて定期再ビルド(Cron Trigger)を扱うため、自前のエントリを使う
    entrypoint: './src/worker.ts',

    // console.error などの記録を残す(無効だとAPIのエラーの原因を後から確かめられないため)
    // ダッシュボードで有効にしてもデプロイ時にこの設定で上書きされるので、ここで指定する
    observability: { enabled: true },

    assets: { notFoundHandling: '404-page' },

    // Notion/RSSの更新を反映するため、30分おきにDeploy Hookを叩いて再ビルドする(src/worker.ts)
    // Deploy Hook URLはシークレット CF_DEPLOY_HOOK_URL で指定する
    // 再ビルドの5分後に、/rss.xmlの新着をDiscordへ通知する(Webhook URLはシークレット DISCORD_NEWS_WEBHOOK_URL)
    // ビルドは1分半ほどで終わるため、5分あればサイトの更新を反映した後に通知できる
    // 再ビルド用の文字列を変える時は src/worker.ts の scheduled も合わせること
    triggers: [
      triggers.scheduled({ schedule: '*/30 * * * *' }),
      triggers.scheduled({ schedule: '5,35 * * * *' }),
    ],

    env: {
      ASSETS: bindings.assets(),

      // アクセスカウンターの集計値と、Discordへ通知済みのお知らせの記録を保存するKV namespace
      COUNTER_KV: bindings.kv({ id: 'cd4e79834fdf48aca8f7d84620519502' }),

      // お問い合わせAPI(/api/contact)の、IPアドレスごとの送信回数制限
      // period は 10 または 60(秒)のみ指定可能。namespace はアカウント内で一意な任意の数値
      // 制限はCloudflareの拠点ごとに数えられるため厳密ではないが、連続送信の歯止めとしては十分
      CONTACT_RATE_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 5, period: 60 } }),

      // アクセスカウンター(/api/counter)の加算の、IPアドレスごとの回数制限
      // 同じ回線(家族・職場など)からの別端末の来訪も数えられるよう、1件ではなく少し余裕を持たせる
      COUNTER_RATE_LIMITER: bindings.rateLimit({ namespace: '1002', simple: { limit: 3, period: 60 } }),

      // 画像API(/api/image)の、IPアドレスごとの回数制限。エッジのキャッシュに無くNotionへ問い合わせる場合だけ数える
      // ギャラリーは画像が多い(200点近く)ため、初回表示でまとめて読み込まれても引っかからない程度にしている
      IMAGE_RATE_LIMITER: bindings.rateLimit({ namespace: '1003', simple: { limit: 100, period: 10 } }),

      // お問い合わせ内容を管理者(自分)宛にメールで送るためのバインディング
      // Email Routing で認証済みの宛先にしか送れないため、外部への迷惑メール送信には悪用できない
      // (宛先はリポジトリに載せないよう、シークレット CONTACT_ADMIN_EMAIL で指定する)
      CONTACT_EMAIL: bindings.sendEmail({ allowedSenderAddresses: ['no-reply@chisamikan.site'] }),

      // 実行時に使うシークレットの名前(値は書かない)。ここに無い名前は、ローカルで .env から読み込まれない
      // 本番に登録されていない名前があるとデプロイが止まるため、足す時は先にダッシュボードで登録する
      // CF_DEPLOY_HOOK_URL はローカルでは使わず、書くとビルドのたびに未設定の警告が出るため書かない
      NOTION_TOKEN: bindings.secret(),
      TURNSTILE_SECRET_KEY: bindings.secret(),
      CONTACT_ADMIN_EMAIL: bindings.secret(),
      CONTACT_FALLBACK_EMAIL: bindings.secret(),
      DISCORD_WEBHOOK_URL: bindings.secret(),
      DISCORD_NEWS_WEBHOOK_URL: bindings.secret(),
    },
  },
});

// 本番の環境変数は、用途に応じて次の2か所に設定してください(ローカル開発では .env を使用。.env.example 参照)。
// - ビルド時に使うもの(NOTION_TOKEN・各DB ID・RSS_FEED_URL・BOOTH_SHOP_URL・TURNSTILE_SITE_KEY):
//   Workers & Pages > このWorker > Settings > Build > Variables and secrets
// - APIと定期実行が実行時に使うシークレット(上の env で bindings.secret() にしたものと
//   CF_DEPLOY_HOOK_URL):
//   Workers & Pages > このWorker > Settings > Variables and Secrets
//   ビルド時の値はWorkerのコードに埋め込まないため、こちらに無いとAPIが動きません。
//
// 公開に使うコマンドはリポジトリではなく、Workers & Pages > このWorker > Settings > Build で設定しています。
// - 本番: npx cf deploy --prebuilt --force
//   (--force が無いと、ダッシュボードでWorkerを変更した後の自動デプロイが、設定の食い違いとみなされて止まることがある)
// - 本番以外のブランチ: npx cf workers versions create --prebuilt
