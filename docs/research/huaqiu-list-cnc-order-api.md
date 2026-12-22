# Huaqiu List CNC Order API

## Request

```bash
curl --location 'https://www.hqcncx.cn/hqcnc/customer/hqsafe/order/query/queryPageOrder' \
--header 'Authorization: 1e6aa617-8663-5a74-adb6-2b7a3394a5e9-6b226cc2' \
--header 'Cache-Control: no-cache' \
--header 'Connection: keep-alive' \
--header 'Content-Type: application/json;charset=UTF-8' \
--header 'Pragma: no-cache' \
--data '{"pageNum":1,"pageSize":20,"counted":true,"reqChannelCode":"web","dateType":"orderTime","keyword":"","orderDateRange":null}'
```

## Response

```json
{
 "errInfo":null,
 "page":{
  "counted":true,
  "pageNum":1,
  "pageSize":20,
  "pages":1,
  "total":1
 },
 "result":[
  {
   "actPayTotalAmount":"0",
   "bizModuleType":2,
   "cTime":"2026-12-22 15:41:40",
   "cancelTime":null,
   "cashUrl":null,
   "couponList":[
    {
     "couponCategory":1,
     "couponId":"1320053588348637191",
     "couponName":"CNC8.5折优惠券（最高抵扣550元）",
     "couponType":3,
     "externalCouponId":"251452565800006189056",
     "orderList":[
      {
       "orderId":"1320053586893213726",
       "orderNo":"CNC11797921530033"
      }
     ]
    }
   ],
   "creatorId":"0",
   "creatorName":null,
   "currentSysTime":"2026-12-22 15:50:12",
   "deliveryTimeCategory":1,
   "deliveryTimeNum":144,
   "deliveryTimeType":"1",
   "discountTotal":"0",
   "estimatedShippingDate":"2026-12-28 22:00:00",
   "evaluationStatus":0,
   "expressBizlineName":"京东标快",
   "expressBizlineNo":"25",
   "expressCode":"jd",
   "expressName":"京东",
   "expressProductCode":"JD_STANDARD",
   "expressType":"PREPAID",
   "finishTime":null,
   "firstPayTime":null,
   "freightDiscountAmt":"0",
   "freightOnlineActualAmt":"12.8",
   "freightOnlineAmt":"12.8",
   "hqId":"6215935",
   "itemList":[
    {
     "actualAmount":"0",
     "adjustFee":"0",
     "cTime":"2026-12-22 15:41:40",
     "creatorId":"0",
     "creatorName":null,
     "currentSysTime":"2026-12-22 15:50:12",
     "deliveryCategory":1,
     "deliveryTimeId":"1318575251000397873",
     "deliveryTimeNum":144,
     "deliveryTimeType":"1",
     "deliveryTimeUnit":"1",
     "discountAmount":"0",
     "freightDiscountAmt":"0",
     "freightShareActualAmt":"12.8",
     "freightShareAmt":"12.8",
     "orderItemId":"1320053586926768198",
     "processDeliveryTimeNum":null,
     "product":{
      "cTime":"2026-12-22 15:41:40",
      "creatorId":"0",
      "creatorName":"",
      "currentSysTime":"2026-12-22 15:50:12",
      "materialColor":"",
      "materialColorId":"0",
      "materialId":"1310661609361768490",
      "materialName":"铝合金6061",
      "materialTypeCode":"LHJ",
      "orderItemId":"1320053586926768198",
      "productHeight":"1.74",
      "productLength":"10.06",
      "productSurfaceArea":"311.52",
      "productVolume":"22.08",
      "productVolumeWeight":"0",
      "productWeight":"59.62",
      "productWidth":"8",
      "roughnessId":"1312151793102225495",
      "roughnessValue":"Ra3.2",
      "toleranceId":"1310777603379953691",
      "toleranceValue":"GB/T 1804-2000 M级",
      "uTime":"2026-12-22 15:41:40",
      "updaterId":"0",
      "updaterName":""
     },
     "productAmount":"0",
     "productDiscountAmt":"0",
     "productFileId":"csQSF0V3VbelwCS-uLLbiU",
     "productImageId":"dse5gozJRoxjYP97EiSXQU",
     "productImageUrl":"https://file1.huaqiu.com/web3/M00/83/D4/wKgzfmsqKWKAKo-iAAHqzurqIqw747.png",
     "productName":"complex_hierarchy-new.step",
     "productStatus":10,
     "productUnitPrice":"0",
     "quantity":1,
     "quoteType":2,
     "refundStatus":0,
     "refundedAmount":null,
     "refundedQuantity":0,
     "surfaceList":[
      "喷砂"
     ],
     "uTime":"2026-12-22 15:41:40",
     "updaterId":"0",
     "updaterName":null
    }
   ],
   "mchTradeNo":"",
   "orderId":"1320053586893213726",
   "orderNo":"CNC11797921530033",
   "orderStatus":100,
   "orderStatusShow":100,
   "orderTime":"2026-12-22 15:41:41",
   "originalPayAmount":"0",
   "payAmount":"0",
   "payTime":null,
   "payTotalAmount":"12.8",
   "payUrlDuration":"0",
   "preAuditRejectTime":null,
   "preAuditRemark":"",
   "preAuditStatus":10,
   "preAuditTime":null,
   "preAuditorUid":0,
   "printDnTime":null,
   "processDeliveryTimeNum":24,
   "productCourierWeight":"59.616",
   "productDiscountAmt":"0",
   "quoteType":2,
   "refundTotalAmount":"0",
   "remark":"",
   "showOrderAmount":"12.8",
   "signWbTime":null,
   "uTime":"2026-12-22 15:41:40",
   "updaterId":"0",
   "updaterName":null,
   "waitPayTime":null
  }
 ],
 "retCode":0,
 "retMsg":null
}
```
