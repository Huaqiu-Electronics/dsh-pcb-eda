/**
 * Captured Huaqiu API responses, used as test fixtures.
 *
 * These are deliberately inlined (not loaded from JSON files) so the test
 * file is fully self-contained and can be inspected alongside assertions.
 * Captured from the live Huaqiu API on 2026-08-24; field values have NOT
 * been redacted because the upstream API is public and unauthenticated.
 *
 * @module @huaqiu/part-search/test/fixtures
 */

/** Full queryPage response with two hits (STM32F410T8Y6TR + STM32L552CET6Q). */
export const QUERY_PAGE_STM32_TWO_HITS = {
  code: 200000,
  message: "success",
  pageSize: 10,
  pageNum: 1,
  pages: 50,
  total: 500,
  result: [
    {
      mpn: "STM32F410T8Y6TR",
      manufacturer: "STMicroelectronics",
      category: "Other Microprocessors",
      category_id: "1382",
      manufacturer_id: "7189",
      image: "//file.elecfans.com/web2/M00/20/D4/pYYBAGGffdaARWG-AAIj7BgK_Kw559.png",
      sku: "",
      attrs: [
        { name: null, name_display: "Lead Free", value: null, value_display: "Yes" },
        { name: null, name_display: "Mount", value: null, value_display: "表面贴装" },
        { name: null, name_display: "Description", value: null, value_display: "支持BAM的STM32动态效率MCU" },
      ],
      likeCount: 0,
      favoriteCount: 0,
      ecadErrCount: 0,
      Value: "STM32F410T8Y6TR",
      package: "",
      Description: "支持BAM的STM32动态效率MCU，带DSP和FPU的高性能ARM Cortex-M4 MCU",
      Datasheet: "//file.elecfans.com/web2/M00/27/84/pYYBAGHCidSAW5gIAB-qvHLb9fo910.pdf",
      huaqiu_pn: "G3338974",
    },
    {
      mpn: "STM32L552CET6Q",
      manufacturer: "STMicroelectronics",
      category: "Other Microprocessors",
      category_id: "1382",
      manufacturer_id: "7189",
      image: "//file.elecfans.com/web2/M00/20/CB/pYYBAGGfb-2AEhhRAALPhyELr_Y580.png",
      sku: "",
      attrs: [
        { name: null, name_display: "Mount", value: null, value_display: "表面贴装" },
      ],
      likeCount: 0,
      favoriteCount: 0,
      ecadErrCount: 0,
      Value: "STM32L552CET6Q",
      package: "QFP48",
      Description: "MCU 32-Bit STM32 ARM Cortex-M33F RISC 512KB Flash 1.71V to 3.6V 48-Pin LQFP Tray",
      Datasheet: "//file.elecfans.com/web2/M00/27/90/poYBAGHCkSuASt29AGUysIyPPMw647.pdf",
      huaqiu_pn: "G5240063",
    },
  ],
};

/** Empty queryPage result. */
export const QUERY_PAGE_EMPTY = {
  code: 200000,
  message: "success",
  pageSize: 10,
  pageNum: 1,
  pages: 0,
  total: 0,
  result: [],
};

/** A queryPage response where every optional field is missing. */
export const QUERY_PAGE_MISSING_OPTIONAL_FIELDS = {
  code: 200000,
  message: "success",
  result: [
    { mpn: "X1" },
  ],
};

/** A queryPage response that returned malformed entries. */
export const QUERY_PAGE_MALFORMED = {
  code: 200000,
  message: "success",
  result: [
    { mpn: "X1" },
    null,
    { notAHit: true },
  ],
};

/** HTTP 200 but business code !== 200000. */
export const QUERY_PAGE_BUSINESS_ERROR = {
  code: 400001,
  message: "bad request",
  result: [],
};

/** Full productDetail response for STM32F410T8Y6TR. */
export const PRODUCT_DETAIL_STM32F410 = {
  code: 200000,
  message: "success",
  result: {
    leaderPartId: "1112770838979264512",
    mfgId: 7189,
    mfg: "STMicroelectronics",
    mpn: "STM32F410T8Y6TR",
    description: "支持BAM的STM32动态效率MCU，带DSP和FPU的高性能ARM Cortex-M4 MCU",
    mfPackageCode: null,
    datasheet: "http://file.elecfans.com/web2/M00/27/84/pYYBAGHCidSAW5gIAB-qvHLb9fo910.pdf",
    image: "//file.elecfans.com/web2/M00/20/D4/pYYBAGGffdaARWG-AAIj7BgK_Kw559.png",
    lifecycle: "",
    cateList: [
      { cateId: 1382, cateName: "其它微处理器", cateDisplayName: "Other Microprocessors", parentId: 1378, level: 2 },
      { cateId: 1378, cateName: "单片机/ARM/DSP", cateDisplayName: "SCM / ARM / DSP", parentId: 0, level: 1 },
    ],
    supplyChainVOList: [],
    groupAttrInfoVOList: [
      {
        attrGroupName: "Function",
        attrInfoVO: [
          { attrId: 159, attrGroup: 1, attrName: "频率", attrValue: "100 MHz", attrShortName: "frequency", attrNameCN: null },
          { attrId: 319, attrGroup: 1, attrName: "输入/输出端数量", attrValue: "23", attrShortName: "number_of_ios", attrNameCN: null },
        ],
      },
      {
        attrGroupName: "Physical",
        attrInfoVO: [
          { attrId: 270, attrGroup: 2, attrName: "安装方式", attrValue: "表面贴装", attrShortName: "mount", attrNameCN: null },
          { attrId: 390, attrGroup: 2, attrName: "制造商封装", attrValue: "UFBGA36", attrShortName: "package", attrNameCN: null },
        ],
      },
      {
        attrGroupName: "Compliance",
        attrInfoVO: [
          { attrId: 237, attrGroup: 3, attrName: "无铅", attrValue: "Yes", attrShortName: "lead_free", attrNameCN: null },
        ],
      },
    ],
    fileInfoVOList: [
      { fileType: "Datasheet", fileName: null, fileUrl: "https://www.st.com/resource/en/datasheet/stm32f410t8.pdf", createTime: "2年前", vendor: "Huaqiu Chip" },
      { fileType: "Datasheet", fileName: "STM32F410T8Y6TR", fileUrl: "//file.elecfans.com/web2/M00/27/84/pYYBAGHCidSAW5gIAB-qvHLb9fo910.pdf", createTime: "2年前", vendor: "Huaqiu Chip" },
    ],
    imageInfoVOList: [
      { vendor: "Huaqiu Chip", imageUrl: "//file.elecfans.com/web2/M00/20/D4/pYYBAGGffdaARWG-AAIj7BgK_Kw559.png" },
      { vendor: "Digikey", imageUrl: "https://media.digikey.com/Renders/STMicro%20Renders/497;36WLCSP-.58-2.70x2.60;;36.jpg" },
    ],
    cadUrlList: [
      { type: "symbol", fileUrl: "https://file.eda.cn/web1/M00/00/51/wKgzJGblXFyAJfpgAAAsHBCUlVI2466786.kicad_sym", fileName: "STM32F410T8Yx", fileType: null, vendorId: 32 },
      { type: "footprint", fileUrl: "https://file.eda.cn/web1/M00/00/36/wKgzI2blV36AcoyGAAAjtUa_6c04372577.kicad_mod", fileName: "ST_WLCSP-36_Die458", fileType: null, vendorId: 32 },
    ],
    localCadUrlList: null,
    simUrlList: [],
    edaTagVOList: [
      { id: 4080203, bizId: "7189-STM32F410T8Y6TR", label: "128KB Flash", name: "128KB Flash", bizType: "pdp", showSort: 999, tag: "feature" },
      { id: 4080204, bizId: "7189-STM32F410T8Y6TR", label: "32KB RAM", name: "32KB RAM", bizType: "pdp", showSort: 999, tag: "feature" },
    ],
    tagImageList: [],
    hasEDAByBoCangKu: null,
    boCangKuToken: null,
    documentId: null,
    xmlId: null,
    fileZip: null,
    isCollect: 0,
    likeCount: 0,
    favoriteCount: 0,
    ecadErrCount: 0,
    huaqiu_pn: "G3338974",
    errAttrs: [],
  },
};

/** productDetail response with no CAD models (symbol/footprint absent). */
export const PRODUCT_DETAIL_NO_CAD_MODELS = {
  code: 200000,
  message: "success",
  result: {
    mfgId: 7189,
    mfg: "STMicroelectronics",
    mpn: "X-NOMODEL",
    description: "Part with no CAD models",
    cateList: [],
    groupAttrInfoVOList: [],
    fileInfoVOList: [],
    imageInfoVOList: [],
    cadUrlList: [],
    simUrlList: [],
    edaTagVOList: [],
    lifecycle: "",
  },
};

/** productDetail response where `result` is null (part not found). */
export const PRODUCT_DETAIL_NOT_FOUND = {
  code: 200000,
  message: "success",
  result: null,
};

/** supply-chain response with a single offer (HQ Chip authorized dealer). */
export const SUPPLY_CHAIN_ONE_OFFER = {
  code: 200000,
  message: "success",
  result: [
    {
      vendorPartId: null,
      mpn: "STM32H743XIH6",
      mfgId: 7189,
      sku: "2500405496",
      vendor: "hqself",
      quantity: 0,
      moq: 0,
      factoryLeadDays: 0,
      packing: null,
      distributorUrl: "https://item.hqchip.com/2500405496.html",
      price: [
        { breakMin: 1, breakMax: 10, usd: null, rmb: 187.0918, cny: null, cad: null, eur: null, aud: null, jpy: null, gbp: null },
        { breakMin: 10, breakMax: null, usd: null, rmb: 181.2608, cny: null, cad: null, eur: null, aud: null, jpy: null, gbp: null },
      ],
      vendorName: "HQ Chip",
      stock: 210,
      batchNumber: "2年内",
      exchangeRate: 1,
      currencyUnit: "¥",
      selected: 0,
      recommend: 1,
      itemPrice: 187.0918,
      isAuthorizedDealers: 1,
    },
  ],
};

/** supply-chain response with multiple offers. */
export const SUPPLY_CHAIN_MULTIPLE_OFFERS = {
  code: 200000,
  message: "success",
  result: [
    {
      mpn: "STM32H743XIH6",
      mfgId: 7189,
      sku: "2500405496",
      vendor: "hqself",
      vendorName: "HQ Chip",
      stock: 210,
      moq: 1,
      factoryLeadDays: 7,
      distributorUrl: "https://item.hqchip.com/2500405496.html",
      price: [{ breakMin: 1, rmb: 187.09, usd: 25.0 }],
      isAuthorizedDealers: 1,
      recommend: 1,
    },
    {
      mpn: "STM32H743XIH6",
      mfgId: 7189,
      sku: "ABC-123",
      vendor: "lcsc",
      vendorName: "LCSC",
      stock: 1500,
      moq: 10,
      factoryLeadDays: 14,
      distributorUrl: "https://lcsc.com/product/abc-123.html",
      price: [{ breakMin: 1, rmb: 175.0, usd: 23.5 }],
      isAuthorizedDealers: 0,
      recommend: 0,
    },
  ],
};

/** supply-chain response with no offers for the requested part. */
export const SUPPLY_CHAIN_EMPTY = {
  code: 200000,
  message: "success",
  result: [],
};

/** supply-chain response where the offer is missing price/stock (degraded). */
export const SUPPLY_CHAIN_MISSING_FIELDS = {
  code: 200000,
  message: "success",
  result: [
    { mpn: "STM32H743XIH6", mfgId: 7189, vendor: "hqself", price: [] },
  ],
};

/** supply-chain business-level error. */
export const SUPPLY_CHAIN_BUSINESS_ERROR = {
  code: 400001,
  message: "bad request",
  result: [],
};
