const labels = {
  'Advertisement management': ['Advertisement management', '广告管理', '廣告管理', '広告管理'],
  'Order page advertisements help': [
    'Configure order page advertisements. Images are uploaded to media storage and the advertisement fields are stored in content metadata.',
    '配置点餐页广告。图片通过媒体上传接口保存，广告字段存入内容 metadata。',
    '設定點餐頁廣告。圖片透過媒體上傳介面儲存，廣告欄位存入內容 metadata。',
    '注文ページの広告を設定します。画像はメディアアップロードで保存し、広告項目はコンテンツの metadata に保存します。'
  ],
  'Refresh': ['Refresh', '刷新', '重新整理', '更新'],
  'New advertisement': ['New advertisement', '新增广告', '新增廣告', '広告を追加'],
  'Edit advertisement': ['Edit advertisement', '编辑广告', '編輯廣告', '広告を編集'],
  'No advertisements yet': ['No advertisements yet', '暂无广告', '尚無廣告', '広告はまだありません'],
  'Image': ['Image', '图片', '圖片', '画像'],
  'Advertisement name': ['Advertisement name', '广告名称', '廣告名稱', '広告名'],
  'Placement': ['Placement', '广告位置', '廣告位置', '掲載位置'],
  'Order page': ['Order page', '点餐页', '點餐頁', '注文ページ'],
  'Store scope': ['Store scope', '适用门店', '適用門市', '対象店舗'],
  'All stores': ['All stores', '全部门店', '全部門市', '全店舗'],
  'Link': ['Link', '跳转', '跳轉', 'リンク'],
  'Enabled': ['Enabled', '启用', '啟用', '有効'],
  'Sort order': ['Sort order', '排序', '排序', '並び順'],
  'Actions': ['Actions', '操作', '操作', '操作'],
  'Edit': ['Edit', '编辑', '編輯', '編集'],
  'Delete': ['Delete', '删除', '刪除', '削除'],
  'Save': ['Save', '保存', '儲存', '保存'],
  'Cancel': ['Cancel', '取消', '取消', 'キャンセル'],
  'Delete this advertisement?': ['Delete this advertisement?', '确定删除这条广告吗？', '確定刪除這則廣告嗎？', 'この広告を削除しますか？'],
  'Upload image': ['Upload image', '上传图片', '上傳圖片', '画像をアップロード'],
  'Replace image': ['Replace image', '更换图片', '更換圖片', '画像を差し替え'],
  'Remove image': ['Remove image', '移除图片', '移除圖片', '画像を削除'],
  'Image upload failed.': ['Image upload failed.', '图片上传失败。', '圖片上傳失敗。', '画像のアップロードに失敗しました。'],
  'Only PNG, JPEG or WebP images up to 10MB are allowed.': [
    'Only PNG, JPEG or WebP images up to 10MB are allowed.',
    '仅支持 10MB 以内的 PNG、JPEG 或 WebP 图片。',
    '僅支援 10MB 以內的 PNG、JPEG 或 WebP 圖片。',
    'PNG・JPEG・WebP 形式の 10MB 以下の画像のみアップロードできます。'
  ],
  'Link type': ['Link type', '跳转类型', '跳轉類型', 'リンク種別'],
  'No link': ['No link', '不跳转', '不跳轉', 'リンクなし'],
  'Coupon activity': ['Coupon activity', '优惠券活动', '優惠券活動', 'クーポン活動'],
  'Lottery campaign': ['Lottery campaign', '抽奖活动', '抽獎活動', '抽選キャンペーン'],
  'Custom URL': ['Custom URL', '自定义链接', '自訂連結', 'カスタム URL'],
  'Select a coupon activity': ['Select a coupon activity', '请选择优惠券活动', '請選擇優惠券活動', 'クーポン活動を選択'],
  'Select a lottery campaign': ['Select a lottery campaign', '请选择抽奖活动', '請選擇抽獎活動', '抽選キャンペーンを選択'],
  'Custom URL placeholder': ['Custom URL placeholder', '/promo 或 https://example.com', '/promo 或 https://example.com', '/promo または https://example.com'],
  'Advertisement saved': ['Advertisement saved', '广告已保存', '廣告已儲存', '広告を保存しました'],
  'Advertisement deleted': ['Advertisement deleted', '广告已删除', '廣告已刪除', '広告を削除しました'],
  'Failed to load advertisements': ['Failed to load advertisements', '加载广告失败。', '載入廣告失敗。', '広告の読み込みに失敗しました。'],
  'Failed to save advertisement': ['Failed to save advertisement', '保存广告失败。', '儲存廣告失敗。', '広告の保存に失敗しました。'],
  'Failed to delete advertisement': ['Failed to delete advertisement', '删除广告失败。', '刪除廣告失敗。', '広告の削除に失敗しました。'],
  'Advertisement name is required.': ['Advertisement name is required.', '请填写广告名称。', '請填寫廣告名稱。', '広告名を入力してください。'],
  'Order page is currently the only placement.': ['Order page is currently the only placement.', '当前仅支持点餐页位置。', '目前僅支援點餐頁位置。', '現在は注文ページのみ対応しています。'],
  'Image is required.': ['Image is required.', '请上传广告图片。', '請上傳廣告圖片。', '広告画像をアップロードしてください。'],
  'Image must be an uploaded path or an http(s) URL.': [
    'Image must be an uploaded path or an http(s) URL.',
    '图片地址必须是上传路径或 http(s) 地址。',
    '圖片網址必須是上傳路徑或 http(s) 網址。',
    '画像 URL はアップロードパスまたは http(s) URL である必要があります。'
  ],
  'Store must be a valid UUID.': ['Store must be a valid UUID.', '门店 UUID 格式不正确。', '門市 UUID 格式不正確。', '店舗 UUID の形式が正しくありません。'],
  'Unknown link type.': ['Unknown link type.', '不支持的跳转类型。', '不支援的跳轉類型。', '未対応のリンク種別です。'],
  'Select a target activity.': ['Select a target activity.', '请选择跳转目标活动。', '請選擇跳轉目標活動。', 'リンク先のキャンペーンを選択してください。'],
  'Target activity must be a valid UUID.': ['Target activity must be a valid UUID.', '目标活动 UUID 格式不正确。', '目標活動 UUID 格式不正確。', 'リンク先の UUID 形式が正しくありません。'],
  'Custom URL is required.': ['Custom URL is required.', '请填写自定义链接。', '請填寫自訂連結。', 'カスタム URL を入力してください。'],
  'Custom URL must be a safe /path or http(s) URL.': [
    'Custom URL must be a safe /path or http(s) URL.',
    '自定义链接必须是安全的 /路径 或 http(s) 地址。',
    '自訂連結必須是安全的 /路徑 或 http(s) 網址。',
    'カスタム URL は安全な /パス または http(s) URL である必要があります。'
  ],
  'Sort order must be a non-negative integer.': ['Sort order must be a non-negative integer.', '排序必须是非负整数。', '排序必須是非負整數。', '並び順は 0 以上の整数にしてください。']
}

export const advertisementMessages = locale => Object.fromEntries(
  Object.entries(labels).map(([key, values]) => [key, values[{ en: 0, zh: 1, 'zh-Hant': 2, ja: 3 }[locale] ?? 0]])
)
