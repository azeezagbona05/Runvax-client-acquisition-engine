/**
 * The RUNVAX WordPress plugin, and the zip it is downloaded as. The plugin copies published articles into WordPress as real posts.
 * It lives here as text so the server can put an organization's own read-only key inside the download: install, activate, done.
 * PHP uses no backticks and no "${", so String.raw keeps it exactly as written.
 */
export const PLUGIN_PHP = String.raw`<?php
/**
 * Plugin Name: RUNVAX Blog
 * Description: Posts the articles you publish on RUNVAX to this WordPress blog, automatically.
 * Version: 1.1.0
 * License: GPLv2 or later
 */

if (!defined('ABSPATH')) exit;

if (file_exists(__DIR__ . '/config.php')) require __DIR__ . '/config.php';

function runvax_key() {
    $k = trim((string) get_option('runvax_blog_key', ''));
    return $k !== '' ? $k : (defined('RUNVAX_BLOG_KEY') ? RUNVAX_BLOG_KEY : '');
}
define('RUNVAX_BLOG_VERSION', '1.1.0');
function runvax_api() { return defined('RUNVAX_BLOG_API') ? RUNVAX_BLOG_API : 'https://runvax.com/api/v1/content'; }

/** Every published article, or a text saying why they could not all be read. */
function runvax_fetch_all() {
    $all = array();
    for ($page = 1; $page <= 20; $page++) {
        $res = wp_remote_get(runvax_api() . '/posts?limit=50&sort=oldest&page=' . $page, array('timeout' => 20, 'headers' => array('Authorization' => 'Bearer ' . runvax_key())));
        if (is_wp_error($res)) return $res->get_error_message();
        $code = (int) wp_remote_retrieve_response_code($res);
        if ($code === 401) return 'The API key is not valid any more. Download the plugin again from RUNVAX, or paste a new key.';
        $body = json_decode(wp_remote_retrieve_body($res), true);
        if ($code !== 200 || !isset($body['data']) || !is_array($body['data'])) return 'RUNVAX answered ' . $code . '. It will try again.';
        $all = array_merge($all, $body['data']);
        if (empty($body['meta']['next_page'])) return $all;
    }
    return 'There are too many articles to read in one run.';
}

function runvax_find_post($id) {
    $found = get_posts(array('post_type' => 'post', 'post_status' => array('publish', 'draft', 'pending', 'private', 'future', 'trash'), 'meta_key' => '_runvax_id', 'meta_value' => $id, 'numberposts' => 1, 'suppress_filters' => true));
    return $found ? $found[0] : null;
}

function runvax_fingerprint($post) { return md5($post->post_title . '|' . $post->post_content . '|' . $post->post_excerpt); }

function runvax_term_ids($items, $taxonomy) {
    $ids = array();
    foreach ((array) $items as $t) {
        $name = sanitize_text_field($t['name']);
        if ($name === '') continue;
        $have = term_exists($name, $taxonomy);
        if (!$have) $have = wp_insert_term($name, $taxonomy);
        if (!is_wp_error($have)) $ids[] = (int) $have['term_id'];
    }
    return $ids;
}

function runvax_set_image($post_id, $a) {
    $url = isset($a['featured_image_url']) ? (string) $a['featured_image_url'] : '';
    if (stripos($url, 'https://') !== 0 || get_post_meta($post_id, '_runvax_image', true) === $url) return;
    require_once ABSPATH . 'wp-admin/includes/media.php';
    require_once ABSPATH . 'wp-admin/includes/file.php';
    require_once ABSPATH . 'wp-admin/includes/image.php';
    $img = media_sideload_image(esc_url_raw($url), $post_id, sanitize_text_field((string) $a['featured_image_alt']), 'id');
    if (is_wp_error($img)) return;
    set_post_thumbnail($post_id, $img);
    update_post_meta($post_id, '_runvax_image', $url);
}

/** Creates or updates one article. Returns 'created', 'updated' or 'same'. Your own edits and deletions in WordPress are respected. */
function runvax_save_article($a, $gone) {
    $id = sanitize_text_field($a['id']);
    $old = runvax_find_post($id);
    if (!$old && in_array($id, $gone, true)) return 'same';
    if ($old) {
        if ($old->post_status === 'trash') return 'same';
        $hidden_by_us = get_post_meta($old->ID, '_runvax_hidden', true) === '1';
        if (get_post_meta($old->ID, '_runvax_updated', true) === $a['updated_at'] && !$hidden_by_us) return 'same';
        if (get_post_meta($old->ID, '_runvax_print', true) !== runvax_fingerprint($old)) {
            runvax_result($id, $old->ID, 'kept', 'Edited in WordPress, so it was left as it is.');
            return 'same';
        }
    }
    $data = array(
        'post_type' => 'post',
        'post_title' => sanitize_text_field($a['title']),
        'post_content' => wp_kses_post($a['content_html']),
        'post_excerpt' => sanitize_textarea_field($a['excerpt']),
    );
    if ($old) {
        $data['ID'] = $old->ID;
        if (get_post_meta($old->ID, '_runvax_hidden', true) === '1') $data['post_status'] = 'publish';
        $post_id = wp_update_post(wp_slash($data), true);
    } else {
        $data['post_status'] = 'publish';
        $data['post_name'] = sanitize_title($a['slug']);
        $data['post_author'] = (int) get_option('runvax_blog_author', 1);
        $time = strtotime((string) $a['published_at']);
        if ($time) {
            $data['post_date_gmt'] = gmdate('Y-m-d H:i:s', $time);
            $data['post_date'] = get_date_from_gmt($data['post_date_gmt']);
        }
        $post_id = wp_insert_post(wp_slash($data), true);
    }
    if (is_wp_error($post_id) || !$post_id) {
        runvax_result($a['id'], 0, 'failed', is_wp_error($post_id) ? $post_id->get_error_message() : 'WordPress did not save it.');
        return 'same';
    }
    update_post_meta($post_id, '_runvax_id', $id);
    update_post_meta($post_id, '_runvax_updated', $a['updated_at']);
    delete_post_meta($post_id, '_runvax_hidden');
    update_post_meta($post_id, '_runvax_print', runvax_fingerprint(get_post($post_id)));
    $cats = runvax_term_ids($a['categories'], 'category');
    if ($cats) wp_set_post_terms($post_id, $cats, 'category');
    $tags = runvax_term_ids($a['tags'], 'post_tag');
    if ($tags) wp_set_post_terms($post_id, $tags, 'post_tag');
    foreach (array('_runvax_seo_title' => 'seo_title', '_yoast_wpseo_title' => 'seo_title', 'rank_math_title' => 'seo_title', '_runvax_seo_desc' => 'meta_description', '_yoast_wpseo_metadesc' => 'meta_description', 'rank_math_description' => 'meta_description') as $meta => $field) {
        update_post_meta($post_id, $meta, wp_slash(sanitize_text_field((string) $a[$field])));
    }
    runvax_set_image($post_id, $a);
    if (!empty($a['canonical_url'])) {
        foreach (array('_runvax_canonical', '_yoast_wpseo_canonical', 'rank_math_canonical_url') as $meta) update_post_meta($post_id, $meta, esc_url_raw($a['canonical_url']));
    }
    return $old ? 'updated' : 'created';
}

/** Collects what happened in this run, to tell RUNVAX. */
function runvax_result($id, $post_id, $status, $error = '') {
    $GLOBALS['runvax_results'][$id] = array('postId' => $id, 'remoteId' => $post_id ? (string) $post_id : '', 'url' => $post_id ? (string) get_permalink($post_id) : '', 'status' => $status, 'error' => $error);
}

/** Tells RUNVAX which articles are where. Only changes are sent; a failed report is simply sent again next time. */
function runvax_report($live) {
    foreach ($live as $id) {
        if (isset($GLOBALS['runvax_results'][$id])) continue;
        $p = runvax_find_post($id);
        if ($p) runvax_result($id, $p->ID, $p->post_status === 'publish' ? 'published' : 'draft');
    }
    $sent = (array) get_option('runvax_blog_reported', array());
    $changed = array();
    foreach ((array) ($GLOBALS['runvax_results'] ?? array()) as $id => $item) {
        if (($sent[$id] ?? '') !== md5(wp_json_encode($item))) $changed[$id] = $item;
    }
    $batches = $changed ? array_chunk($changed, 100, true) : array(array());
    foreach ($batches as $batch) {
        $site = array('url' => home_url(), 'name' => get_bloginfo('name'), 'platform' => 'wordpress', 'version' => RUNVAX_BLOG_VERSION, 'notifyUrl' => rest_url('runvax/v1/notify'), 'needSecret' => get_option('runvax_blog_secret', '') === '');
        $res = wp_remote_post(preg_replace('#/content$#', '/connect/report', runvax_api()), array('timeout' => 20, 'headers' => array('Authorization' => 'Bearer ' . runvax_key(), 'Content-Type' => 'application/json'), 'body' => wp_json_encode(array('site' => $site, 'items' => array_values($batch)))));
        if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) return;
        $body = json_decode(wp_remote_retrieve_body($res), true);
        if (!empty($body['secret'])) update_option('runvax_blog_secret', $body['secret'], false);
        foreach ($batch as $id => $item) $sent[$id] = md5(wp_json_encode($item));
        update_option('runvax_blog_reported', $sent, false);
    }
}

/** RUNVAX says something changed. Only a correctly signed, recent message starts a sync. */
function runvax_signature_ok($header, $body, $secret) {
    if ($secret === '' || !preg_match('/^t=(\d+),(.+)$/', (string) $header, $m)) return false;
    if (abs(time() - (int) $m[1]) > 300) return false;
    $expected = 'v1=' . hash_hmac('sha256', $m[1] . '.' . $body, $secret);
    foreach (explode(',', $m[2]) as $part) if (hash_equals($expected, $part)) return true;
    return false;
}
add_action('rest_api_init', function () {
    register_rest_route('runvax/v1', '/notify', array('methods' => 'POST', 'permission_callback' => '__return_true', 'callback' => function ($request) {
        if (!runvax_signature_ok($request->get_header('x-runvax-signature'), $request->get_body(), (string) get_option('runvax_blog_secret', ''))) return new WP_REST_Response(array('ok' => false), 401);
        wp_schedule_single_event(time(), 'runvax_sync_event', array('nudge-' . time()));
        spawn_cron();
        return new WP_REST_Response(array('ok' => true), 200);
    }));
});

/** The whole copy. Safe to run again and again. */
function runvax_sync() {
    if (runvax_key() === '') return runvax_note('No API key yet.');
    if (get_transient('runvax_lock')) return 'A sync is already running.';
    set_transient('runvax_lock', 1, 600);
    if (function_exists('set_time_limit')) @set_time_limit(300);
    $articles = runvax_fetch_all();
    if (!is_array($articles)) { delete_transient('runvax_lock'); return runvax_note($articles); }
    $gone = (array) get_option('runvax_blog_imported', array());
    $count = array('created' => 0, 'updated' => 0, 'same' => 0, 'hidden' => 0);
    $live = array();
    foreach ($articles as $a) {
        $count[runvax_save_article($a, $gone)]++;
        $live[] = sanitize_text_field($a['id']);
    }
    // Unpublished on RUNVAX: becomes a draft here. Only after every page was read, so an outage never hides anything.
    $mine = get_posts(array('post_type' => 'post', 'post_status' => 'publish', 'meta_key' => '_runvax_id', 'numberposts' => -1, 'suppress_filters' => true));
    foreach ($mine as $p) {
        if (in_array(get_post_meta($p->ID, '_runvax_id', true), $live, true)) continue;
        wp_update_post(array('ID' => $p->ID, 'post_status' => 'draft'));
        update_post_meta($p->ID, '_runvax_hidden', '1');
        runvax_result(get_post_meta($p->ID, '_runvax_id', true), $p->ID, 'draft', 'Unpublished on RUNVAX.');
        $count['hidden']++;
    }
    update_option('runvax_blog_imported', array_values(array_unique(array_merge($gone, $live))), false);
    runvax_report($live);
    delete_transient('runvax_lock');
    return runvax_note($count['created'] . ' new, ' . $count['updated'] . ' updated, ' . $count['hidden'] . ' unpublished.');
}

function runvax_note($text) {
    update_option('runvax_blog_status', gmdate('Y-m-d H:i') . ' UTC: ' . $text, false);
    return $text;
}

add_filter('cron_schedules', function ($s) {
    $s['runvax_ten'] = array('interval' => 600, 'display' => 'Every 10 minutes');
    return $s;
});
add_action('runvax_sync_event', 'runvax_sync');

register_activation_hook(__FILE__, function () {
    update_option('runvax_blog_author', get_current_user_id() ?: 1);
    if (!wp_next_scheduled('runvax_sync_event')) wp_schedule_event(time() + 600, 'runvax_ten', 'runvax_sync_event');
    wp_schedule_single_event(time(), 'runvax_sync_event'); // the first copy starts straight away
});
register_deactivation_hook(__FILE__, function () { wp_clear_scheduled_hook('runvax_sync_event'); });
add_filter('get_canonical_url', function ($url, $post) {
    $c = get_post_meta($post->ID, '_runvax_canonical', true);
    return $c ? $c : $url;
}, 10, 2);

/** The description for search engines, unless an SEO plugin already prints one. */
add_action('wp_head', function () {
    if (!is_singular('post') || defined('WPSEO_VERSION') || class_exists('RankMath')) return;
    $d = get_post_meta(get_the_ID(), '_runvax_seo_desc', true);
    if ($d) echo '<meta name="description" content="' . esc_attr($d) . '">' . "\n";
}, 1);

add_action('admin_menu', function () {
    add_options_page('RUNVAX Blog', 'RUNVAX Blog', 'manage_options', 'runvax-blog', 'runvax_blog_settings');
});

function runvax_blog_settings() {
    if (!current_user_can('manage_options')) return;
    if (isset($_POST['runvax_action'])) {
        check_admin_referer('runvax_blog');
        $key = trim((string) wp_unslash($_POST['runvax_blog_key'] ?? ''));
        if (preg_match('/^rvx_live_[A-Za-z0-9_-]{43}$/', $key)) update_option('runvax_blog_key', $key, false);
        echo '<div class="notice notice-info"><p>' . esc_html(runvax_sync()) . '</p></div>';
    }
    echo '<div class="wrap"><h1>RUNVAX Blog</h1>';
    echo '<p>' . (runvax_key() !== '' ? 'Connected. Articles you publish on RUNVAX are posted here automatically.' : 'Paste an API key from RUNVAX to connect.') . '</p>';
    echo '<p><b>Last sync:</b> ' . esc_html(get_option('runvax_blog_status', 'not yet')) . '</p>';
    echo '<form method="post">';
    wp_nonce_field('runvax_blog');
    echo '<p><label>API key (only to replace the built-in one)<br><input type="password" name="runvax_blog_key" class="regular-text" autocomplete="off"></label></p>';
    echo '<p><button class="button button-primary" name="runvax_action" value="sync">Save and sync now</button></p></form></div>';
}
`;

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A plain zip (files stored, not compressed): enough for WordPress and needs no library. */
export function zipStored(files: Array<{ name: string; data: string }>): Buffer {
  const local: Buffer[] = [], central: Buffer[] = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), data = Buffer.from(f.data), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    local.push(h, name, data); central.push(c, name); offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

const phpString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
export function pluginZip(key: string, apiBase: string): Buffer {
  return zipStored([
    { name: 'runvax-blog/runvax-blog.php', data: PLUGIN_PHP },
    { name: 'runvax-blog/config.php', data: `<?php\nif (!defined('ABSPATH')) exit;\n// Your organization's key. It can read your published articles and report where they were posted. Revoke it in RUNVAX at any time.\ndefine('RUNVAX_BLOG_KEY', ${phpString(key)});\ndefine('RUNVAX_BLOG_API', ${phpString(apiBase)});\n` },
  ]);
}
